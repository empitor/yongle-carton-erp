import { rows } from '../../schema/rows.js';
/**
 * 未到票就退货：退货当时按这批到货的暂估单价冲减暂估，不等到票（财务同步时做，events.sync 末尾调用）。
 *
 * 做法和部分到票留余量暂估一样：红冲当时的暂估凭证，按剩下的金额另出一张（凭证来源 purchase_return，
 * module_id 是退货单，红冲的那张也挂到这张退货单上），往来金额、estimate_remaining、estimate_voucher_id 跟着改。
 * 到票时 invoice-blue.ts 只转回剩下的暂估，不用改。退货撤销时同样一红一出，把冲掉的加回来。
 * 到过票以后才撤销的退货也加回（按供应商开票时没开这几件处理，凭证摘要写明），之后供应商补开这几件的票按部分到票照常关联。
 * 发票其实已含这几件的，财务在应付往来详情里红冲那张恢复凭证（派生凭证的红冲，ledger/derived-vouchers.ts 的 purchase_return）：
 * 应付金额、余量暂估跟着改回（undoRestore），补扫不再恢复。恢复凭证要先记账才能红冲（撤回作废会被补扫当成没恢复过，又恢复一遍）。
 *
 * 退了多少钱：按到货那一行的暂估不含税额 × 退货数量 / 实际入库数量（整数分，proportion 不用浮点）。
 * 这张退货冲了多少按凭证算（returnBooked：挂在它上面的凭证在应付上的净借方），大于 0 是冲过、0 是没冲；
 * 恢复过没有看挂没挂着恢复暂估的凭证（restoredReturns，摘要开头是 restoreText，系统生成的凭证不能改摘要）：
 * 到票时红冲暂估的红字凭证会跟着原暂估挂到退货单上，到过票的退货净额不准，不能按净额认恢复过没有。
 * 不另记状态。成本计算按同一个算法给退货流水计价（returnValue）；恢复和它的红冲按凭证日期那个月补进、扣出库存（restoreParts）。
 *
 * 分界：冲减只处理这批到货还没确认过发票的；已到票的退货仍走红字发票。到货凭证还没记账、当前暂估凭证还没记账、
 * 操作人没有财务编辑权限的，这次先不做，下次同步再看（不拦业务）。
 */
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { quantityUnits, today } from '../../../core/shared/index.js';
import { financeRecordNames } from '../../shared/index.js';
import { isSuperMode, many, one, storedData, type Actor, type Store } from '../../../core/server/index.js';
import { financeFacts } from '../../../finance-facts/server/index.js';
import { financeAudit, financeError } from '../base/core.js';
import { proportion } from '../base/amounts.js';
import { FinanceLedger } from '../ledger/ledger.js';
import { FinanceService } from '../ledger/finance-service.js';
import { isReversed } from '../base/reversal-pairs.js';
import { entry, row } from '../base/query.js';
import { rescaleInstallments } from '../parties/terms.js';
import { bookingDate } from '../base/periods.js';
import { bookedArrivalEvent } from '../costing/costing-arrivals.js';
import { readSnapshot, type EventSnapshot } from './source-snapshot.js';
import { unsyncedProblem } from './source-scan.js';
import type { VoucherRecord } from '../ledger/voucher-read.js';

const bookedRow = z.object({ id: z.number(), net: z.number() });
/** 退货撤销恢复暂估的凭证摘要开头：恢复过没有按它认（restoredReturns） */
const restoreText = financeRecordNames.return_restore + ' ';
/** 红冲恢复暂估凭证的红字凭证和另出的余量暂估凭证的摘要开头：成本计算按它认哪张红字是撤销恢复（restoreParts） */
const undoText = financeRecordNames.return_restore_undo + ' ';
const returnFlags = z.object({ id: z.number(), restored: z.number() });
/**
 * 冲过暂估的退货（挂着没作废的退货凭证；posted 为真时只看已记账的），各自恢复过没有（有没有恢复暂估的凭证）。
 * ids 不给是全部挂过凭证的退货。
 */
function restoredReturns(db: DatabaseSync, q: { posted: boolean; ids?: readonly number[] }) {
  return many(
    db,
    returnFlags,
    `SELECT module_id AS id,max(reversal_of IS NULL AND substr(description,1,length(?1))=?1) AS restored
      FROM fin_vouchers WHERE module_source='purchase_return' AND ${q.posted ? "status='posted'" : "status<>'void'"}
      AND (?2 IS NULL OR module_id IN (SELECT value FROM json_each(?2))) GROUP BY module_id`,
    restoreText,
    q.ids ? JSON.stringify(q.ids) : null,
  );
}
/** 这几张退货各冲了多少暂估（分），一次查完：挂在它上面的没作废的凭证在应付（2202）上的净借方；没挂凭证的不在结果里（算 0） */
function returnBooked(db: DatabaseSync, returnIds: readonly number[]) {
  const booked = many(
    db,
    bookedRow,
    `SELECT v.module_id AS id,sum((e.debit-e.credit)*(CASE WHEN v.reversal_of IS NULL THEN 1 ELSE -1 END)) AS net
      FROM fin_vouchers v JOIN fin_entries e ON e.voucher_id=v.id
      WHERE v.module_source='purchase_return' AND v.status<>'void' AND e.account_code LIKE '2202%'
      AND v.module_id IN (SELECT value FROM json_each(?)) GROUP BY v.module_id`,
    JSON.stringify(returnIds),
  );
  return new Map(booked.map((b) => [b.id, b.net]));
}

type ReturnLine = { lineIndex: number; quantity: string };
/** 退货逐行退掉的暂估金额（分）：到货那一行的暂估不含税额 × 退货数量 / 实际入库数量，带上那一行的库存品 */
export function returnLineValues(snapshot: EventSnapshot, lines: ReturnLine[]) {
  return lines.map((l) => {
    const line = snapshot.doc?.lines?.[l.lineIndex];
    const net = Number(snapshot.money?.lines[l.lineIndex]?.net ?? 0);
    const stocked = quantityUnits(line?.stockedQuantity ?? '0');
    return { stockId: Number(line?.stockId), value: stocked ? proportion(net, quantityUnits(l.quantity), stocked) : 0 };
  });
}
/** 退货退掉的暂估金额合计（分） */
export const returnValue = (snapshot: EventSnapshot, lines: ReturnLine[]) =>
  returnLineValues(snapshot, lines).reduce((n, l) => n + l.value, 0);

/** 这几张退货各自按到货单记过账的那条事件（bookedArrivalEvent）逐库存品退掉的暂估金额；找不到到货事件的不在里面 */
function returnStockValues(db: DatabaseSync, returnIds: readonly number[]) {
  const result = new Map<number, Map<number, number>>();
  for (const r of returnIds.length ? financeFacts.purchases.returnRows(db, returnIds) : []) {
    const event = bookedArrivalEvent(db, String(r.arrivalId));
    if (!event) continue;
    const perStock = new Map<number, number>();
    for (const l of returnLineValues(readSnapshot(event), financeFacts.purchases.returnLines(r)))
      perStock.set(l.stockId, (perStock.get(l.stockId) ?? 0) + l.value);
    result.set(r.id, perStock);
  }
  return result;
}

/**
 * 成本计算给退货流水计价：只算冲过暂估的退货（挂着已记账的退货冲暂估凭证），按到货单记过账的那条事件
 * （bookedArrivalEvent，和撤销到货冲回暂估同一个找法）的暂估单价算。返回 退货单编号 → 库存品 → 退掉的暂估金额。
 * 没冲过暂估的（已到票后才退的）不在里面，照旧只扣数量，金额由红字发票体现。退货撤销加回的暂估不在这里，见 restoreParts。
 */
export function returnCosts(db: DatabaseSync, returnIds: string[]) {
  const result = new Map<string, Map<number, number>>();
  if (!returnIds.length) return result;
  const booked = restoredReturns(db, { posted: true, ids: returnIds.map(Number) });
  for (const [id, perStock] of returnStockValues(db, booked.map((b) => b.id))) result.set(String(id), perStock);
  return result;
}

const restoreVoucher = z.object({ id: z.number(), returnId: z.number(), sign: z.number() });
/**
 * end 为止已记账的恢复暂估凭证（加回）和它们被红冲的红字凭证（扣出），逐库存品的金额，键是“rs:凭证编号”。
 * 成本计算在凭证那个月补进库存（以前的成本计算用过的键不再用，和到票调差一样）：恢复记得比退货撤销那个月的成本晚，
 * 也照样进库存。到票时红冲暂估的红字凭证（摘要“到票红冲暂估”）、恢复时红冲上一张暂估的红字凭证不算。
 */
export function restoreParts(db: DatabaseSync, end: string) {
  const found = many(
    db,
    restoreVoucher,
    `SELECT v.id,v.module_id AS returnId,CASE WHEN v.reversal_of IS NULL THEN 1 ELSE -1 END AS sign FROM fin_vouchers v
      WHERE v.module_source='purchase_return' AND v.status='posted' AND v.date<=?1 AND CASE WHEN v.reversal_of IS NULL
        THEN substr(v.description,1,length(?2))=?2
        ELSE substr(v.description,1,length(?3))=?3 AND EXISTS(SELECT 1 FROM fin_vouchers x WHERE x.id=v.reversal_of
          AND x.reversal_of IS NULL AND substr(x.description,1,length(?2))=?2) END`,
    end,
    restoreText,
    undoText,
  );
  const values = returnStockValues(db, [...new Set(found.map((v) => v.returnId))]);
  return found.flatMap((v) =>
    [...(values.get(v.returnId) ?? [])].map(([stockId, value]) => ({ k: 'rs:' + v.id, stockId, value: v.sign * value })),
  );
}

/**
 * 到货应付：往来一行，加上来源事件的快照、到货那张暂估凭证（另出暂估照它的科目）、确认过发票没有
 * （事件、凭证都是联表查到的，不会空着）
 */
const payableRow = rows.fin_obligations.extend({
  event_id: z.number(),
  voucher_id: z.number(),
  snapshot: rows.fin_events.shape.snapshot,
  estimate_template: z.number(),
  invoiced: z.number(),
});
/** 往来 o 确认过发票（有没作废、不是草稿的发票关联它） */
const invoicedPayable = `EXISTS(SELECT 1 FROM fin_invoice_links l JOIN fin_invoices i ON i.id=l.invoice_id
        WHERE l.obligation_id=o.id AND i.status NOT IN ('draft','void'))`;
/**
 * 到货应付（FROM 和 WHERE，o 是往来、e 是到货事件）：到货凭证已生成并记账、往来没被替代、没被冲销。
 * 退货撤销后恢复暂估在它们上面找，到过票的也算。
 */
const arrivalPayables = `FROM fin_obligations o JOIN fin_events e ON e.id=o.event_id
      JOIN fin_vouchers v ON v.id=e.voucher_id
      WHERE e.source_kind='arrival' AND e.status='generated' AND o.kind='payable'
      AND o.reversal_of IS NULL AND o.tax_status<>'superseded' AND v.status='posted' AND NOT ${isReversed('o')}`;
/** 挂着暂估的到货应付：还没确认过发票的。哪张到货挂着暂估（estimateArrivals）和退货冲减找的那笔（arrivalPayable）同一个条件 */
const estimatePayables = `${arrivalPayables} AND NOT ${invoicedPayable}`;

/** 这张到货单的应付：冲减找挂着暂估的；撤销后恢复（restore）到过票的也找 */
function arrivalPayable(db: DatabaseSync, arrivalId: number, restore: boolean) {
  return one(
    db,
    payableRow,
    `SELECT o.*,e.snapshot,e.voucher_id AS estimate_template,${invoicedPayable} AS invoiced
      ${restore ? arrivalPayables : estimatePayables} AND e.source_id=? ORDER BY o.id DESC LIMIT 1`,
    String(arrivalId),
  );
}

/** 现在挂着暂估应付的到货单编号（退货冲暂估、撤销后加回都只能落在它们上面） */
function estimateArrivals(db: DatabaseSync) {
  return many(db, z.object({ id: z.string() }), `SELECT DISTINCT e.source_id AS id ${estimatePayables}`).map((a) => Number(a.id));
}

/** 一张要记的退货：窗口给的退货单（不带内容原文）和读出来的明细 */
type ReturnToBook = Omit<ReturnType<typeof financeFacts.purchases.returnRows>[number], 'document'> & { lines: ReturnLine[] };
/** 一张退货这次怎么记：凭证日期、摘要、子请求号的前缀，冲减前后的暂估和现在那张暂估凭证，退掉多少、是不是撤销后加回 */
type Rebooking = {
  r: ReturnToBook;
  o: z.output<typeof payableRow>;
  voucher: VoucherRecord | null;
  current: number;
  target: number;
  date: string;
  description: string;
  step: string;
  value: number;
  restore: boolean;
};

/**
 * 红冲现在那张暂估凭证，按冲减（恢复）后的金额另出一张（科目照原来到货那张暂估凭证：借原材料、贷应付供应商），
 * 两张都挂到这张退货单上。返回新出的暂估凭证（冲到 0 的没有）。
 */
function rebookEstimate(store: Store, ledger: FinanceLedger, user: Actor, b: Rebooking): number | null {
  const db = store.db;
  const { r, o, voucher, current, target, date, description, step } = b;
  const tag = (voucherId: number) =>
    db.prepare("UPDATE fin_vouchers SET module_source='purchase_return',module_id=? WHERE id=?").run(r.id, voucherId);
  if (voucher && current) {
    const red = ledger.reverse(
      user,
      voucher.header.id,
      { version: voucher.header.version, requestId: step + ':red', date, description },
      { linked: true },
    );
    tag(red.header.id);
  }
  // 科目照到货那张暂估凭证：到过票的往来上 voucher_id 已经换成发票凭证了
  const template = ledger.get(user, o.estimate_template).entries;
  const material = template.find((e) => e.debit > 0),
    party = template.find((e) => e.auxiliary_kind === 'supplier');
  if (!target || !material || !party) return null;
  const auxiliary = { kind: 'supplier' as const, id: String(party.auxiliary_id), name: String(party.auxiliary_name) };
  return ledger.createLinked(user, 'purchase_return', r.id, {
    date,
    description,
    requestId: step,
    entries: [entry(material.account_code, target, 0), entry(party.account_code, 0, target, auxiliary)],
  }).header.id;
}

/**
 * 一张退货这次能不能记、怎么记（只读）：冲减找不到挂着暂估的应付（已到票、启用前的到货），恢复找不到到货应付，
 * 金额为 0 或冲成负数、暂估凭证还没记账的，这次不做，返回 null。补扫前判断有没有要补的和真去记（ReturnEstimates 的 pending、book）都按它。
 */
function planReturn(db: DatabaseSync, ledger: FinanceLedger, user: Actor, r: ReturnToBook): Rebooking | null {
  const restore = r.status === 'reversed';
  const o = arrivalPayable(db, r.arrivalId, restore);
  if (!o) return null;
  const value = returnValue(readSnapshot({ id: o.event_id, snapshot: o.snapshot }), r.lines);
  const current = o.estimate_remaining ?? o.amount_cents;
  const currentVoucher = o.estimate_remaining == null ? o.voucher_id : o.estimate_voucher_id;
  const target = restore ? current + value : current - value;
  if (!value || target < 0) return null;
  const voucher = currentVoucher ? ledger.get(user, currentVoucher) : null;
  if (voucher && voucher.header.status !== 'posted') return null;
  // 冲减记在退货那天；恢复记在撤销退货那天（北京时间），不早于退货日
  // 也不早于现在那张暂估凭证（红冲日期不能早于原凭证），所以同步不会因为日期出错；
  // 那天所在月份已结账的，记到最早没结账月份的 1 号（bookingDate）
  const reversedOn = today(new Date(r.updatedAt));
  const wanted = [restore ? reversedOn : '', r.date, voucher?.header.date ?? ''].reduce((a, b) => (b > a ? b : a));
  const step = 'return-estimate:' + r.id + ':' + (restore ? 'restore' : 'reduce');
  const description = !restore
    ? financeRecordNames.return_reduce + ' ' + r.number
    : restoreText + r.number + (o.invoiced ? '（到货已到票，按发票没开这几件恢复；发票已含这几件的，请记账后在应付往来详情里红字冲销本凭证）' : '');
  return { r, o, voucher, current, target, date: bookingDate(db, wanted), description, step, value, restore };
}

/** 按 planReturn 记一张退货（冲减暂估，撤销的加回） */
function bookReturn(store: Store, ledger: FinanceLedger, user: Actor, plan: Rebooking) {
  const db = store.db;
  const { r, o, value, restore, target } = plan;
  const before = row(db, 'fin_obligations', o.id);
  const replacement = rebookEstimate(store, ledger, user, plan);
  const amount = o.amount_cents + (restore ? value : -value);
  db.prepare(
    'UPDATE fin_obligations SET amount_cents=?,estimate_remaining=?,estimate_voucher_id=?,version=version+1 WHERE id=?',
  ).run(amount, target, replacement, o.id);
  rescaleInstallments(db, o.id, amount);
  const after = { ...row(db, 'fin_obligations', o.id), returnId: r.id, value };
  financeAudit(store, user, {
    action: restore ? 'return_restore' : 'return_reduce',
    entity: 'fin_obligations',
    id: o.id,
    before,
    after,
  });
}

type Header = VoucherRecord['header'];
/**
 * 红冲一张恢复暂估凭证怎么记（只读）：按红冲前的余量暂估减去加回的金额，和退货冲减同一套（bookReturn）；
 * 不能红冲时是原因
 */
function restoreUndo(db: DatabaseSync, v: Header, date: string): Rebooking | string {
  if (!v.description.startsWith(restoreText)) return '只有“退货撤销恢复暂估”的凭证能在这里红冲，退货冲暂估的凭证跟着退货单走。';
  if (v.status !== 'posted') return '恢复暂估的凭证要先记账，再红字冲销。';
  const changed = '这张恢复凭证之后暂估又变过（到票、又退货或单据更正），不能单独红冲。';
  const o = one(
    db,
    payableRow,
    `SELECT o.*,e.snapshot,e.voucher_id AS estimate_template,${invoicedPayable} AS invoiced
      FROM fin_obligations o JOIN fin_events e ON e.id=o.event_id
      WHERE o.estimate_voucher_id=? AND o.reversal_of IS NULL`,
    v.id,
  );
  const [found] = financeFacts.purchases.returnRows(db, [Number(v.module_id)]);
  if (!o || !found) return changed;
  const { document, ...rest } = found;
  const r = { ...rest, lines: financeFacts.purchases.returnLines({ ...rest, document }) };
  const value = returnValue(readSnapshot({ id: o.event_id, snapshot: o.snapshot }), r.lines);
  const current = o.estimate_remaining ?? 0;
  if (!value || current < value) return changed;
  const step = 'return-restore-undo:' + v.id;
  const description = undoText + r.number;
  return { r, o, voucher: null, current, target: current - value, date, description, step, value, restore: false };
}

/** 派生凭证红冲前查：恢复暂估凭证能不能红冲（能是 null） */
export function restoreUndoBlocker(db: DatabaseSync, v: Header) {
  const plan = restoreUndo(db, v, v.date);
  return typeof plan === 'string' ? plan : null;
}

/** 红冲恢复暂估凭证的红字凭证摘要：开头是 undoText，成本计算按它扣出 */
export function restoreUndoText(db: DatabaseSync, v: Header, reason: string) {
  const [r] = financeFacts.purchases.returnRows(db, [Number(v.module_id)]);
  return undoText + (r?.number ?? '') + '：' + reason;
}

/**
 * 恢复暂估凭证红冲以后（派生凭证的红冲先出了红字凭证 red）：按红冲前的余量暂估减去加回的金额另出一张暂估凭证
 * （减到 0 的不出），应付金额、estimate_remaining、estimate_voucher_id 跟着改回；和退货冲减同一套（bookReturn），
 * 恢复凭证已经红冲过，这里不再红冲现在那张。
 */
export function undoRestore(store: Store, user: Actor, v: Header, red: Header) {
  const plan = restoreUndo(store.db, v, red.date);
  if (typeof plan === 'string') financeError(plan, 409);
  bookReturn(store, new FinanceLedger(store), user, plan);
}

/** 采购退货暂估只由有财务编辑权限的人（或超级管理员模式）在补扫时记；只能看财务的人补扫时不记 */
const booksReturns = (user: Actor) => isSuperMode(user) || user.permissions.includes('finance:edit');

/**
 * 要在财务记一笔的采购退货（按编号排）：还挂着暂估应付的到货的退货里（向窗口按到货单圈，不读全部退货）
 * 已确认、还没冲过暂估的；和冲过暂估、还没恢复、现在已撤销的（到货到过票的也算，restoredReturns）。
 * 冲没冲过、恢复过没有看财务自己记的凭证。语句条数固定：挂暂估的到货、圈退货、冲过多少、冲过没恢复的、读它们里
 * 已撤销的（向窗口按状态要，没撤销的不读原文）各一句。
 */
function returnRowsToBook(db: DatabaseSync) {
  const arrivals = estimateArrivals(db);
  const found = arrivals.length ? financeFacts.purchases.returnsOfArrivals(db, arrivals) : [];
  const confirmed = found.filter((r) => r.status === 'confirmed');
  const booked = confirmed.length ? returnBooked(db, confirmed.map((r) => r.id)) : new Map<number, number>();
  const reduce = confirmed.filter((r) => !booked.get(r.id));
  const unrestored = restoredReturns(db, { posted: false }).flatMap((r) => (r.restored ? [] : [r.id]));
  const restore = unrestored.length ? financeFacts.purchases.returnRows(db, unrestored, 'reversed') : [];
  return [...reduce, ...restore].sort((a, b) => a.id - b.id);
}

/** 要在财务记一笔、内容读不出来的采购退货（补扫逐张跳过的）的单号：体检报（source-scan-check.ts 的 unreadableSources） */
export function unreadableReturns(db: DatabaseSync) {
  return returnRowsToBook(db).flatMap(({ document, ...r }) =>
    storedData.unreadable(() => financeFacts.purchases.returnLines({ ...r, document })) ? [r.number] : [],
  );
}

/** 这个人补扫时要看的采购退货：没有财务编辑权限的一张都不看，内容读不出来的逐张跳过（core 的 storedData，键是“purchase_return:编号”） */
function returnsToBook(store: Store, user: Actor): ReturnToBook[] {
  if (!booksReturns(user)) return [];
  return returnRowsToBook(store.db).flatMap(({ document, ...r }) => {
    const record = { kind: 'purchase_return', id: String(r.id), content: document, problem: unsyncedProblem(r.number) };
    const lines = storedData.readOrSkip(store.db, record, () => financeFacts.purchases.returnLines({ ...r, document }));
    return lines ? [{ ...r, lines }] : [];
  });
}

/**
 * 一次补扫里要看的采购退货：只读一次（第一次用到时），判断要不要补（pending）和真去记（book）共用；
 * 记过的从名单里拿掉，同一次补扫的后几批不会再记。没有财务编辑权限的人一张都不看。
 */
export class ReturnEstimates extends FinanceService {
  private candidates: ReturnToBook[] | undefined;
  constructor(
    store: Store,
    private readonly user: Actor,
  ) {
    super(store);
  }
  private list() {
    this.candidates ??= returnsToBook(this.store, this.user);
    return this.candidates;
  }
  /** 有没有这次真能记的（只读，补扫前判断要不要开写事务，events.ts 的 pending；和记的时候同一个 planReturn） */
  pending() {
    return this.list().some((r) => planReturn(this.store.db, this.ledger, this.user, r) !== null);
  }
  /** 记进暂估：一张一张算了就记（同一张到货的几张退货，后一张按前一张记完的暂估算），返回记了几张 */
  book() {
    const left: ReturnToBook[] = [];
    for (const r of this.list()) {
      const plan = planReturn(this.store.db, this.ledger, this.user, r);
      if (plan) bookReturn(this.store, this.ledger, this.user, plan);
      else left.push(r);
    }
    const done = this.list().length - left.length;
    this.candidates = left;
    return done;
  }
}
