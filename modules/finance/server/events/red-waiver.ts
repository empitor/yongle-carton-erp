/**
 * 撤销的到货到过票、供应商不开红票：财务核对无误后，把留在原材料里等红票的金额转主营业务成本（借 5401、贷 1403，
 * 凭证来源 red_waiver，module_id 是原应付往来）。货款照发票付，原应付不动；已抵扣的进项税不自动转出，摘要提醒；
 * 之后红票来了照常确认、对方科目由人选，成本计算不再冲库存（costing-invoice-adjust.ts）。
 * 一笔应付只转一次（有没作废的转成本凭证就不再转）。先预览（金额、摘要、digest），再带 digest 确认，预览以后数据变了回 409。
 * 没记账的转成本凭证可以撤回（作废）；记了账的不能撤回，成本计算已经按它冲了库存。
 * 转成本凭证没记账时不能确认这笔应付的红票（assertNoPendingWaiver）：成本计算只认记了账的转成本，
 * 两边都悬着时分不清红票该不该冲库存。
 * 凭证日期不能早于到货撤销那个月（那个月已结账的不早于最早没结账的月份）：成本计算按凭证月份冲库存，撤销以前货还在。
 */
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type { Actor } from '../../../core/server/index.js';
import { assertPreviewCurrent, exists, one, previewDigest } from '../../../core/server/index.js';
import { centsText, dateSchema, previewDigestSchema } from '../../../core/shared/index.js';
import { financeFacts } from '../../../finance-facts/server/index.js';
import { rows } from '../../schema/rows.js';
import { financeActor, financeAudit, financeError, financeWrite } from '../base/core.js';
import { assertSourcesCaughtUp } from '../base/sync-health.js';
import { entry, id, request } from '../base/query.js';
import { readEvent } from './event-shared.js';
import { bookingDate } from '../base/periods.js';
import { periodOf } from '../base/days.js';
import { financeTemplate } from '../base/template.js';
import { FinanceService } from '../ledger/finance-service.js';
import { bookedArrivalEvent } from '../costing/costing-arrivals.js';
import { heldForRed } from '../costing/costing-origins.js';

/** 算等红票的金额时取到哪天为止已记账的调差、红票（全部） */
const ALL_POSTED = '9999-12-31';
const payable = rows.fin_obligations.pick({ id: true, amount_cents: true });
const waiver = rows.fin_vouchers.pick({ id: true, status: true, version: true });
const confirmInput = request.extend({ date: dateSchema, digest: previewDigestSchema });
const confirmed = z.object({ voucherId: z.number(), amount: z.number() });
const withdrawn = z.object({ voucherId: z.number() });

/** 确认采购红票前：原蓝票关联的应付上有没记账的转成本凭证就拦下 */
export function assertNoPendingWaiver(db: DatabaseSync, blueInvoiceId: number) {
  const pending = `SELECT 1 FROM fin_invoice_links l JOIN fin_vouchers w ON w.module_source='red_waiver' AND w.module_id=l.obligation_id
      WHERE l.invoice_id=? AND w.status NOT IN ('posted','void')`;
  if (exists(db, pending, blueInvoiceId))
    financeError('这张蓝票关联的应付有还没记账的“红票不来转成本”凭证，请先记账或撤回转成本凭证，再确认红票。', 409);
}

export class FinanceRedWaiver extends FinanceService {

  /** 预览：哪笔应付、转多少、凭证摘要，和确认时要带回的 digest（要财务编辑权限） */
  preview(actor: Actor | null, rawId: unknown) {
    financeActor(actor, 'finance:edit');
    return this.plan(id.parse(rawId));
  }

  /** 按预览确认：出一张借主营业务成本、贷原材料的凭证（待记账），回凭证编号和金额 */
  confirm(actor: Actor | null, rawId: unknown, raw: unknown) {
    const user = financeActor(actor, 'finance:edit'),
      key = id.parse(rawId);
    const v = confirmInput.parse(raw);
    const call = { action: 'events.red_waiver', input: { ...v, key }, result: confirmed };
    return financeWrite(this.store, user, call, () => {
      assertSourcesCaughtUp(this.store.db);
      const plan = this.plan(key);
      assertPreviewCurrent(v.digest, plan.digest);
      const date = bookingDate(this.store.db, v.date);
      if (plan.earliestDate && date < plan.earliestDate)
        financeError('转成本日期不能早于到货撤销那个月（' + periodOf(plan.earliestDate) + '）。');
      const mapping = financeTemplate(this.store, 'inventory');
      const voucher = this.ledger.createLinked(user, 'red_waiver', plan.obligationId, {
        date,
        description: plan.description,
        requestId: v.requestId,
        entries: [entry(mapping('sales'), plan.amount, 0), entry(mapping('raw'), 0, plan.amount)],
      });
      const after = { obligationId: plan.obligationId, voucherId: voucher.header.id, amount: plan.amount };
      financeAudit(this.store, user, {
        action: 'red_waiver',
        entity: 'fin_vouchers',
        id: voucher.header.id,
        before: null,
        after,
      });
      return { voucherId: voucher.header.id, amount: plan.amount };
    });
  }

  /** 撤回没记账的转成本凭证（作废），回作废的凭证编号 */
  withdraw(actor: Actor | null, rawId: unknown, raw: unknown) {
    const user = financeActor(actor, 'finance:edit'),
      key = id.parse(rawId);
    const v = request.parse(raw);
    return financeWrite(this.store, user, { action: 'events.red_waiver_withdraw', input: { ...v, key }, result: withdrawn }, () => {
      const { o } = this.payableOf(key);
      const w = one(
        this.store.db,
        waiver,
        "SELECT id,status,version FROM fin_vouchers WHERE module_source='red_waiver' AND module_id=? AND status<>'void'",
        o.id,
      );
      if (!w) financeError('这笔应付没有转成本凭证。', 409);
      if (w.status === 'posted') financeError('转成本凭证已记账，不能撤回。', 409);
      const ref = { version: w.version, requestId: 'red-waiver:' + w.id + ':' + w.version };
      this.ledger.transition(user, w.id, 'void', ref, { linked: true });
      return { voucherId: w.id };
    });
  }

  /** 到货事件 → 记过账的那条到货事件和它的原应付；到货单要已撤销或被替代 */
  private payableOf(eventId: number) {
    const db = this.store.db;
    const e = readEvent(db, eventId);
    if (e.source_kind !== 'arrival' || !financeFacts.stock.reversedArrivals(db).includes(e.source_id))
      financeError('只有已撤销或被更正替代的到货单能把等红票的金额转成本。', 409);
    const booked = bookedArrivalEvent(db, e.source_id);
    const o = booked
      ? one(
          db,
          payable,
          "SELECT id,amount_cents FROM fin_obligations WHERE event_id=? AND kind='payable' AND reversal_of IS NULL",
          booked.id,
        )
      : undefined;
    if (!booked || !o) financeError('这张到货单没有记过账的应付，没有等红票的金额。', 409);
    return { e, booked, o };
  }

  /** 能不能转、转多少：没转过、没有没记账的红票、还留着等红票的金额 */
  private plan(eventId: number) {
    const db = this.store.db;
    const { e, booked, o } = this.payableOf(eventId);
    if (exists(db, "SELECT 1 FROM fin_vouchers WHERE module_source='red_waiver' AND module_id=? AND status<>'void'", o.id))
      financeError('这笔应付已经转过主营业务成本。', 409);
    const unpostedRed = `SELECT 1 FROM fin_invoices r JOIN fin_invoice_links l ON l.invoice_id=r.original_id
        LEFT JOIN fin_vouchers v ON v.id=r.voucher_id
        WHERE l.obligation_id=? AND r.status='red' AND coalesce(v.status,'') NOT IN ('posted','void')`;
    if (exists(db, unpostedRed, o.id)) financeError('这笔应付还有没记账的红票，先记账再看还差多少。', 409);
    const amount = heldForRed(db, booked.id, ALL_POSTED);
    if (amount <= 0) financeError('这张到货单没有留着等红票的金额。', 409);
    const number = e.source_number ?? '到货单 ' + e.source_id;
    const description =
      '红票不来转成本 ' + number + '（核对无误，' + centsText(amount) + ' 元转主营业务成本；进项税没有自动转出，需要时另做凭证）';
    const digest = previewDigest({ eventId, obligation: o, amount });
    const reversed = financeFacts.stock.arrivalReversalDates(db, [e.source_id]).get(e.source_id);
    const day = reversed?.own ?? reversed?.replaced;
    /** 最早能填的日期：到货撤销那个月 1 号（已结账的是最早没结账月份的 1 号）；查不到撤销那天的不限 */
    const earliestDate = day ? bookingDate(db, periodOf(day) + '-01') : null;
    return { eventId, obligationId: o.id, number, amount, description, digest, earliestDate };
  }
}
