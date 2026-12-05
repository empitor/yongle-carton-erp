import { rows } from '../../schema/rows.js';
/** 发票关联往来的读和判定：发票详情（含关联的往来）、往来还能不能挂发票、整张红冲后还能重开多少。 */
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { quantityString } from '../../../core/shared/index.js';
import { many, one } from '../../../core/server/index.js';
import { financeError } from '../base/core.js';
import { assertSourcesCaughtUp } from '../base/sync-health.js';
import { lapsedStatuses, sourceIs } from '../events/source-scan.js';
import { expectSum, sumRow } from '../base/finance-rows.js';
import { row } from '../base/query.js';
import { redReleasedByObligation, reissueReleasedByObligation } from './red-invoices.js';
import { isReversed } from '../base/reversal-pairs.js';
import { recordKind } from '../parties/obligation-sql.js';

const obligation = rows.fin_obligations.shape;
/**
 * 发票关联的一笔往来：关联一行，加上往来日期和金额、来源事件、来源单号和来源明细（JSON 文字）、
 * 往来是应收还是应付（kind）、没有来源单据的是哪种（record_kind，见 obligation-sql.ts）
 */
const linkedObligation = rows.fin_invoice_links.extend({
  date: obligation.date,
  obligation_amount: obligation.amount_cents,
  event_id: obligation.event_id,
  source_number: z.string().nullable(),
  source_lines: z.string().nullable(),
  kind: obligation.kind,
  record_kind: z.enum(['opening', 'interest']).nullable(),
});
/** 发票详情：发票一行和它关联的往来（数量另给文字，页面回传关联时用） */
export const invoiceDetailSchema = z.object({
  invoice: rows.fin_invoices,
  links: z.array(linkedObligation.extend({ quantity: z.string().nullable() })),
});
export type InvoiceDetail = z.output<typeof invoiceDetailSchema>;
/** 发票和它关联的往来（带来源单号、来源明细） */
export function invoiceDetail(db: DatabaseSync, key: number): InvoiceDetail {
  const links = many(
    db,
    linkedObligation,
    `SELECT l.*,o.date,o.amount_cents AS obligation_amount,o.event_id,e.source_number,
      json_extract(e.snapshot,'$.doc.lines') AS source_lines,o.kind,${recordKind('o', 'ov')} AS record_kind
      FROM fin_invoice_links l JOIN fin_obligations o ON o.id=l.obligation_id LEFT JOIN fin_events e ON e.id=o.event_id
      LEFT JOIN fin_vouchers ov ON ov.id=o.voucher_id
      WHERE invoice_id=? ORDER BY obligation_id`,
    key,
  )
    // 库里存千分位整数 quantity_units；页面回传关联时用的是 quantity 文字，两边要对得上。
    .map((l) => ({ ...l, quantity: l.quantity_units == null ? null : quantityString(l.quantity_units) }));
  return { invoice: row(db, 'fin_invoices', key), links };
}

/**
 * 被替代（superseded）的往来、冲销行本身、已被更正冲销的旧往来、凭证已作废的往来，已撤销或被更正替代的到货名下的往来都不能再挂发票，
 * 关联和确认时都要查。冲销按红字凭证没作废算（reversal-pairs.ts 的 isReversed），和来源更正认原往来的口径一致。
 */
export function assertInvoiceableObligation(db: DatabaseSync, obligationId: number, voided: (arrival: string) => string) {
  // 要看到货撤没撤销、往来被没被替代：补扫没成功时先拦下（sync-health.ts）
  assertSourcesCaughtUp(db);
  // SQL 的真假是 1/0；凭证编号有值却联不到凭证时 v.status 是 NULL，整个条件可能是 NULL（按不算处理）
  const stale = one(
    db,
    z.object({ n: z.number().nullable(), voided: z.string().nullable() }),
    `SELECT o.tax_status='superseded' OR (o.voucher_id IS NOT NULL AND v.status='void') OR o.reversal_of IS NOT NULL
          OR ${isReversed('o')} AS n,
        CASE WHEN e.source_kind='arrival' AND ${sourceIs('e', 'reversed')} THEN coalesce(e.source_number,e.source_id) END AS voided
        FROM fin_obligations o LEFT JOIN fin_vouchers v ON v.id=o.voucher_id LEFT JOIN fin_events e ON e.id=o.event_id
        WHERE o.id=?`,
    lapsedStatuses(db),
    obligationId,
  );
  if (!stale) financeError('往来单不存在。', 404);
  // 撤销以后到票已转走的暂估就定了（撤销那个月的成本按它冲回库存），再关联发票那个月就对不上；
  // 关联时和确认待确认发票时各自说怎么办（voided 收到货单号）
  if (stale.voided !== null) financeError(voided(stale.voided));
  if (stale.n) financeError('该往来单已被更正或冲销，请关联更正后的往来单。');
}

/**
 * 发票开错重开：原发票整张红冲释放出来的额度可以由新蓝票重开，减去已经重开过的。
 * 折让、退货这类只冲一部分的红票不释放额度，否则再开一张蓝票就把折让抵消了。
 * 重开的发票不再冲暂估（暂估在第一次到票时已经转回），关联记录的对应暂估记为 0 以示区分；
 * 销售重开（开票确认收入）也用同一个标记，表示这笔关联整笔是重开、往来已经加回。
 */
export function reissueCapacity(db: DatabaseSync, obligationId: number, exceptInvoice: number) {
  const released = reissueReleasedByObligation(db, [obligationId]).get(obligationId) || 0;
  const reissued = expectSum(one(
    db, sumRow,
    `SELECT coalesce(sum(l.amount_cents),0) AS n FROM fin_invoice_links l JOIN fin_invoices i ON i.id=l.invoice_id
        WHERE l.obligation_id=? AND i.id<>? AND i.gross>0
        AND i.status NOT IN ('draft','void') AND l.estimate_cents=0`,
    obligationId,
    exceptInvoice,
  ));
  return released - reissued;
}

/**
 * 销售发票关联一笔应收还能开多少：往来金额减去已确认蓝票关联的（被红票冲掉的不占额度）；超了只能用整张红冲释放的额度重开，
 * 返回整笔算重开的金额（没用重开额度是 0），再超就拦。两种确认收入口径一样：关联时、确认时（出不出凭证都）查。
 * exceptInvoice 是这张发票自己（它还是待确认，不算在已开里）。
 */
export function saleInvoiceRoom(
  db: DatabaseSync,
  o: { id: number; amount_cents: number },
  amount: number,
  exceptInvoice: number,
) {
  const prior =
    expectSum(one(
      db, sumRow,
      `SELECT coalesce(sum(l.amount_cents),0) AS n FROM fin_invoice_links l
          JOIN fin_invoices i ON i.id=l.invoice_id WHERE l.obligation_id=? AND i.status='normal'`,
      o.id,
    )) - (redReleasedByObligation(db, [o.id], true).get(o.id) || 0);
  // 开票确认收入时红票会冲减应收，整张红冲后应收为 0；这时重开的蓝票只能用整张红冲释放的额度，
  // 整笔算重开（确认时把应收加回）。折让红票不释放额度。
  const room = o.amount_cents - prior;
  if (amount <= room) return 0;
  if (room < 0 || amount > reissueCapacity(db, o.id, exceptInvoice)) financeError('累计开票超过送货价税金额。');
  return amount;
}
