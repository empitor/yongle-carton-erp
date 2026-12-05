import { rows } from '../../schema/rows.js';
/**
 * 成本计算要查的以前的记录：上次成本计算的时间点、跨期补登的流水，
 * 冲销送货或完工单时找原出库、原完工入库的成本（同月的按本月算，以前月份的按当时记下的），
 * 撤销或更正到货时按这批还挂着的暂估冲回。
 */
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { quantityUnits } from '../../../core/shared/index.js';
import { one } from '../../../core/server/index.js';
import { financeFacts } from '../../../finance-facts/server/index.js';
import type { ReversalOriginal, StockMovement as Movement } from '../base/finance-facts-types.js';
import { bookedArrivalEvent, costedArrivalEvent, excludeArrivalMovements } from './costing-arrivals.js';
import { adjustedSplit, adjustedTotals, clearedEstimate, clearedEstimates, spreadAdjustment } from './costing-invoice-adjust.js';
import { readSnapshot, type EventSnapshot } from '../events/source-snapshot.js';
import { returnCosts } from '../events/return-estimates.js';
import { proportion } from '../base/amounts.js';
import { markOf, readCostingDetails, type Mark } from './costing-details.js';
import type { CompletionOrigin, ReversalOrigin, Sale } from './costing-month.js';
import { periodOf } from '../base/days.js';
import { adjacentPeriod } from '../base/periods.js';

const stockKinds = financeFacts.stock.kinds();

/** 某个月成本计算执行记录（kind='costing'），没算过是 undefined */
export function costingJob(db: DatabaseSync, period: string) {
  return one(db, rows.fin_period_jobs, "SELECT * FROM fin_period_jobs WHERE kind='costing' AND period=?", period);
}

/**
 * 跨期补登：日期在这个月以前、上个月成本算完以后才登记的流水（以前的月份都算过成本，它们没算进去）。
 * 按推荐口径计入第一个还没算成本的月份，也就是这个月。exclude 是不计成本的到货单（unbookedVoidArrivals），
 * asOf 只取那个时间点以前登记的（结账检查用）。
 */
export function lateMovements(db: DatabaseSync, period: string, exclude: readonly string[], asOf?: Mark) {
  const job = costingJob(db, adjacentPeriod(period, -1));
  if (!job) return [];
  const after = markOf(readCostingDetails(job));
  return financeFacts.stock.movements(db, { dates: { before: period + '-01' }, after, asOf, excludeSources: excludeArrivalMovements(exclude) });
}

/** 那次成本计算记下的一笔成本：[流水, 分, 科目] 里的分和科目 */
const recordedCost = z.object({ cost: z.number(), counter: z.string() });
/** 某个月成本计算明细里记下的一笔出库（list 是 issues）或完工入库（receipts）的成本和对方科目 */
function recordedOf(db: DatabaseSync, list: 'issues' | 'receipts', period: string, movementId: string) {
  return one(
    db,
    recordedCost,
    `SELECT json_extract(x.value,'$[1]') AS cost,json_extract(x.value,'$[2]') AS counter
      FROM fin_period_jobs j,json_each(j.details,?) x
      WHERE j.kind='costing' AND j.period=? AND json_extract(x.value,'$[0]')=?`,
    '$.' + list,
    period,
    movementId,
  );
}

/** 一条冲销流水（flow_reversal）找原单据要的几项 */
type ReversalMovement = Pick<Movement, 'stockId' | 'quantity' | 'sourceId' | 'date'>;

/**
 * 冲销送货或完工单（flow_reversal）退回的库存找原单据流水（originals）：
 * 原流水都在本月、且不晚于冲销 → same（送货、领料按负数出库冲回）；
 * 原出库都在以前月份、且当时的成本计算记下了成本 → 按记下的成本和对方科目冲回
 * （送货冲回主营业务成本，生产领料冲回生产成本）；
 * 其他情况查不到原成本，返回 null，要在“计算成本”窗口填金额并选对方科目。
 */
function reversalOrigin(db: DatabaseSync, m: ReversalMovement, start: string, originals: ReversalOriginal[]): ReversalOrigin | null {
  if (!originals.length || originals.reduce((n, o) => n - o.quantity, 0) !== m.quantity) return null;
  if (originals.every((o) => o.date >= start && o.date <= m.date))
    return { same: true, originals: originals.map((o) => o.id) };
  if (m.quantity < 0 || originals.some((o) => o.date >= start)) return null;
  const parts = new Map<string, number>(),
    sales: Sale[] = [];
  let cost = 0;
  for (const o of originals) {
    const recorded = recordedOf(db, 'issues', periodOf(o.date), o.id);
    if (!recorded) return null;
    cost += recorded.cost;
    parts.set(recorded.counter, (parts.get(recorded.counter) ?? 0) + recorded.cost);
    if (o.origin === 'delivery' && o.kind === stockKinds.finished)
      sales.push({
        id: o.id,
        orderId: o.orderId,
        customerId: o.customerId,
        productId: o.productId,
        cost: -recorded.cost,
      });
  }
  return { same: false, cost, parts: [...parts], sales };
}

/**
 * 冲销完工单扣回的成品（flow_reversal 成品出库）找原完工入库（originals 是窗口查到的原完工入库流水）：
 * 本月完工且不晚于冲销 → same，按本月算出的完工成本冲回；
 * 以前月份记下了完工成本 → 按原成本冲回生产成本；查不到返回 null，按月末均价出库，要在“计算成本”窗口选对方科目。
 */
function completionOrigin(
  db: DatabaseSync,
  m: ReversalMovement,
  start: string,
  originals: Pick<ReversalOriginal, 'id' | 'quantity' | 'date'>[],
): CompletionOrigin | null {
  if (originals.length !== 1 || originals[0].quantity !== -m.quantity) return null;
  const [original] = originals;
  if (original.date >= start) return original.date <= m.date ? { same: true } : null;
  const recorded = recordedOf(db, 'receipts', periodOf(original.date), original.id);
  return recorded ? { same: false, cost: recorded.cost, counter: recorded.counter } : null;
}

/**
 * 撤销或更正冲回到货（红字入库）：按这批到货还挂着的暂估冲减入库，返回金额（分），到票全部转走的是 0。
 * 还挂着的暂估 = 记账那条事件快照里这种料各行的暂估，减去到票时已经转走的（按各行暂估占比分摊，和到票调差同一个分摊）。
 * 明确填 0 单价、按 0 成本入库的到货冲回也是 0（costedArrivalEvent）。
 * 冲回数量和原到货对不上、或这批到货没记过账（启用前的到货就是这样）返回 null，要人在“计算成本”窗口选对方科目。
 */
function arrivalOrigin(db: DatabaseSync, m: ReversalMovement, originals: ReversalOriginal[]): number | null {
  const event = m.sourceId == null ? undefined : costedArrivalEvent(db, m.sourceId);
  if (!event || originals.reduce((n, o) => n + o.quantity, 0) !== -m.quantity) return null;
  const lines = linesOfStock(readSnapshot(event), -clearedEstimate(db, event.id), m.stockId);
  if (lines.reduce((n, { line }) => n + quantityUnits(line.stockedQuantity ?? '0'), 0) !== -m.quantity) return null;
  return sumAmounts(lines);
}

/** 到货快照里这种料的各行，原暂估加上分摊到的 change（按各行暂估占比，和到票调差同一个分摊） */
const linesOfStock = (snapshot: EventSnapshot, change: number, stockId: number) =>
  spreadAdjustment(snapshot, 0, change).filter(({ line }) => line.stockId === stockId);
const sumAmounts = (lines: { amount: number }[]) => lines.reduce((n, l) => n + l.amount, 0);

/**
 * 这些库存品上撤销过的到货还挂在库存里、等红票冲的金额（分，按库存品合计）：撤销冲回的是还挂着的暂估，
 * 留在库存里的是到过票的部分，即这批进了库存的金额（原暂估加上到票调差、红票冲减）减去冲回的。
 * 数量为 0 时只留这部分等红票，其余（均价差这类）结清。adjusted 和成本计算同一个口径（见 adjustedTotals）。
 */
export function awaitingRed(
  db: DatabaseSync,
  stockIds: number[],
  month: { end: string; exclude: readonly string[]; asOf?: { mark: Mark; applied: Set<string> } },
) {
  const held = new Map<number, number>();
  const { end, exclude } = month;
  const scope = { stockIds, end, asOf: month.asOf?.mark, excludeSources: excludeArrivalMovements(exclude) };
  const batches = financeFacts.stock.undoneArrivals(db, scope).flatMap(({ sourceId, stockId }) => {
    const event = bookedArrivalEvent(db, sourceId);
    return event ? [{ stockId, event }] : [];
  });
  const adjusted = adjustedTotals(db, month.end, batches.map((b) => b.event.id), month.asOf?.applied);
  for (const { stockId, event } of batches) {
    const snapshot = readSnapshot(event);
    const booked = sumAmounts(linesOfStock(snapshot, adjusted.get(event.id) ?? 0, stockId));
    const undone = sumAmounts(linesOfStock(snapshot, -clearedEstimate(db, event.id), stockId));
    held.set(stockId, (held.get(stockId) ?? 0) + booked - undone);
  }
  return held;
}

/**
 * 一批撤销的到货还留在库存里等红票的金额（分，各种料合计），和 awaitingRed 同一个口径：进了库存的（原暂估加上到票调差、
 * 红票冲减、转成本）减去撤销冲回的（原暂估减去到票时转走的），合起来就是转走的暂估加上调差和冲减。end 为止已记账的才算。
 * 几条到货事件一起算（事件 → 分），语句数不随事件条数涨（业务单据列表批量用）。
 */
export function heldForRed(db: DatabaseSync, eventIds: readonly number[], end: string) {
  const cleared = clearedEstimates(db, eventIds);
  const adjusted = adjustedTotals(db, end, [...eventIds]);
  return new Map(eventIds.map((id) => [id, (cleared.get(id) ?? 0) + (adjusted.get(id) ?? 0)]));
}

/** 只取采购退货流水时排除掉的来源（取出来以后仍按来源再筛一遍） */
const notReturns = (['manual', 'arrival', 'production', 'delivery', 'reversal', 'maintenance'] as const).map((origin) => ({ origin }));

/** 这些库存品到 end 为止的采购退货流水，按退货单、库存品合计退掉的数量（退货撤销加回的抵掉） */
function returnedQuantities(db: DatabaseSync, stockIds: number[], end: string, asOf?: Mark) {
  const wanted = new Set(stockIds);
  const before = adjacentPeriod(periodOf(end), 1) + '-01';
  const returned = new Map<string, Map<number, number>>();
  for (const m of financeFacts.stock.movements(db, { dates: { before }, asOf, exclude: notReturns })) {
    if (m.origin !== 'purchaseReturn' || m.sourceId === null || !wanted.has(m.stockId)) continue;
    const perStock = returned.get(m.sourceId) ?? new Map<number, number>();
    perStock.set(m.stockId, (perStock.get(m.stockId) ?? 0) - m.quantity);
    returned.set(m.sourceId, perStock);
  }
  return returned;
}

/**
 * 这些库存品上已到票后才退的货还在等红票冲的金额（分，按库存品合计）：退货只扣了数量，到过票的金额还留在库存里等供应商红票。
 * 按这批到货到票后的单价估：退掉的数量 × 到票后的单价。这批到货已经来过红票的不再留：红票到了就按到了的算，
 * 和供应商少退、多退的差额照常结清（同只有一种退货时的规矩）。
 * 按暂估冲过的退货（returnCosts 里有的）退货时已经冲了金额，不算；到货没到过票的也不算。
 * 数量为 0 时和 awaitingRed 一起留着等红票，其余结清。month 同 awaitingRed。
 */
export function awaitingReturnRed(
  db: DatabaseSync,
  stockIds: number[],
  month: { end: string; asOf?: { mark: Mark; applied: Set<string> } },
) {
  const held = new Map<number, number>();
  if (!stockIds.length) return held;
  const returned = returnedQuantities(db, stockIds, month.end, month.asOf?.mark);
  const priced = returnCosts(db, [...returned.keys()]);
  const unpriced = [...returned.keys()].filter((id) => !priced.has(id)).map(Number);
  /** 到货事件 → 这批到货各库存品退掉的数量 */
  const batches = new Map<number, { event: NonNullable<ReturnType<typeof bookedArrivalEvent>>; qty: Map<number, number> }>();
  for (const r of unpriced.length ? financeFacts.purchases.returnRows(db, unpriced) : []) {
    const event = bookedArrivalEvent(db, String(r.arrivalId));
    if (!event || clearedEstimate(db, event.id) <= 0) continue;
    const batch = batches.get(event.id) ?? { event, qty: new Map<number, number>() };
    for (const [stockId, qty] of returned.get(String(r.id)) ?? []) batch.qty.set(stockId, (batch.qty.get(stockId) ?? 0) + qty);
    batches.set(event.id, batch);
  }
  const split = adjustedSplit(db, month.end, [...batches.keys()], month.asOf?.applied);
  for (const { event, qty } of batches.values()) {
    const snapshot = readSnapshot(event);
    const { blue, red } = split.get(event.id) ?? { blue: 0, red: 0 };
    // 红票到过了就按到了的算（供应商少退的差额照常结清），只有一张红票都没到的才估着留
    if (red) continue;
    for (const [stockId, back] of qty) {
      const invoiced = linesOfStock(snapshot, blue, stockId);
      const stocked = invoiced.reduce((n, { line }) => n + quantityUnits(line.stockedQuantity ?? '0'), 0);
      if (back <= 0 || !stocked) continue;
      const value = proportion(sumAmounts(invoiced), back, stocked);
      if (value > 0) held.set(stockId, (held.get(stockId) ?? 0) + value);
    }
  }
  return held;
}

/**
 * 一条冲销流水按哪条路找到的原单据：completion 是冲销完工单扣回的成品，arrival 是撤销或更正冲回的到货（金额是要冲减的入库），
 * reversal 是其余（送货、完工单冲销退回的库存）
 */
export type ReversalLookup =
  | { kind: 'completion'; origin: CompletionOrigin | null }
  | { kind: 'arrival'; origin: number | null }
  | { kind: 'reversal'; origin: ReversalOrigin | null };
/** 找原单据的一条冲销流水：流水编号、库存品种类，加 ReversalMovement 那几项 */
type OriginMovement = ReversalMovement & Pick<Movement, 'id' | 'kind'>;
/** 成品出库的冲销流水是冲销完工单扣回的成品 */
const isCompletionBack = (m: OriginMovement) => m.kind === stockKinds.finished && m.quantity < 0;

/**
 * 一批冲销流水各自的原流水，用窗口的 find 一次查完（来源编号空着的没有原流水）：按流水编号取。
 */
function originalsOf<R>(
  moves: readonly OriginMovement[],
  find: (keys: { sourceId: string; itemId: number }[]) => R[][],
): (m: OriginMovement) => R[] {
  const keyed = moves.flatMap((m) => (m.sourceId == null ? [] : [{ id: m.id, key: { sourceId: m.sourceId, itemId: m.stockId } }]));
  const found = find(keyed.map((k) => k.key));
  const byId = new Map(keyed.map(({ id }, i) => [id, found[i] ?? []]));
  return (m) => byId.get(m.id) ?? [];
}

/**
 * 冲销流水找原单据的唯一入口（计算成本和“计算成本”窗口要填什么都走这里），一批一起找（流水编号 → 结果）：
 * 成品出库（冲销完工单扣回）找原完工入库，冲回到货的按原暂估，其余找原单据流水。
 * origin 为 null 的是系统查不到原成本、要人填金额或选对方科目的。
 */
export function originsOf(db: DatabaseSync, moves: readonly OriginMovement[], start: string): Map<string, ReversalLookup> {
  const completed = originalsOf(moves.filter(isCompletionBack), (keys) => financeFacts.stock.completionOriginals(db, keys));
  const reversed = originalsOf(
    moves.filter((m) => !isCompletionBack(m)),
    (keys) => financeFacts.stock.reversalOriginals(db, keys),
  );
  const lookup = (m: OriginMovement): ReversalLookup => {
    if (isCompletionBack(m)) return { kind: 'completion', origin: completionOrigin(db, m, start, completed(m)) };
    const originals = reversed(m);
    return originals.some((o) => o.origin === 'arrival')
      ? { kind: 'arrival', origin: arrivalOrigin(db, m, originals) }
      : { kind: 'reversal', origin: reversalOrigin(db, m, start, originals) };
  };
  return new Map(moves.map((m) => [m.id, lookup(m)]));
}
