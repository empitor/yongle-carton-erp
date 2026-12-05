import { rows } from '../../schema/rows.js';
/**
 * 算一个月的成本（只读不写）：期初、跨期调差、完工批次、出入库计价（在 costing-month.ts 的库存账里记）、
 * 制造费用分摊，得出凭证分录和各库存品的数量金额。写凭证和成本明细在 costing.ts 的 commit。
 */
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type { Store } from '../../../core/server/index.js';
import { exists, many, one } from '../../../core/server/index.js';
import { RAW_UNIT } from '../../../core/shared/index.js';
import { financeError } from '../base/core.js';
import { proportion } from '../base/amounts.js';
import type { CostLink, Mark } from './costing-details.js';
import type { manual, opening } from '../../shared/finance-bodies-reports.js';
import { appliedKeys, invoiceAdjustments, spreadAdjustment, type InvoiceAdjustments } from './costing-invoice-adjust.js';
import { isReturn, MonthCostBook, type CompletionOrigin, type Item, type ProductionJob, type ReversalOrigin } from './costing-month.js';
import { financeFacts } from '../../../finance-facts/server/index.js';
import type { StockMovement as Movement } from '../base/finance-facts-types.js';
import { awaitingRed, awaitingReturnRed, lateMovements, originsOf } from './costing-origins.js';
import { arrivalEvents, excludeArrivalMovements, unbookedVoidArrivals } from './costing-arrivals.js';
import { adjacentPeriod, endOfMonth } from '../base/periods.js';
import { restoreParts, returnCosts } from '../events/return-estimates.js';
import { entry } from '../base/query.js';
import { readFinanceSettings } from '../base/settings.js';
import { financeTemplate } from '../base/template.js';

type Opening = z.output<typeof opening>;
type Valuation = z.output<typeof manual>;
const stockKinds = financeFacts.stock.kinds();
/** 成本表只存单位不存种类：按单位认是原材料还是库存商品（期初补回不在流水里的库存品、体检改从成本表读时用） */
export const stockKindOfUnit = (unit: string) => (unit === RAW_UNIT ? stockKinds.raw : stockKinds.finished);
/** 结账检查按那次计算时的口径重算：那次的时间点和用过的到票调差 */
type AsOf = { mark: Mark; applied: Set<string> };
/** 算一个月要的范围：这个月第一天、月末、上个月，和不计成本的到货单（unbookedVoidArrivals） */
type Month = { start: string; date: string; previous: string; exclude: readonly string[] };

/**
 * 制造费用和人工（pool）按完工批次累计分摊：按产量（useOutput）或领料成本占比，每批都是整数分、合计正好等于 pool。
 * 每批的完工成本 = 领料成本 + 分到的费用，写回 job.cost。
 */
function allocateOverhead(
  pool: number,
  jobs: { materials: number; qty: number; unit: string; cost: number }[],
  useOutput: boolean,
) {
  if (pool < 0) financeError('制造费用或人工净额为负，须人工核对。');
  if (pool && useOutput && new Set(jobs.map((j) => j.unit)).size > 1)
    financeError('完工产量单位不同，不能按产量合并分摊。');
  const basis = (job: (typeof jobs)[number]) => (useOutput ? job.qty : job.materials);
  const totalBasis = jobs.reduce((n, j) => n + basis(j), 0);
  if (pool && !totalBasis) financeError('缺少完工分摊基数。');
  let used = 0,
    cumulative = 0;
  for (const job of jobs) {
    cumulative += basis(job);
    const allocated = pool ? proportion(pool, cumulative, totalBasis) : 0;
    job.cost = job.materials + allocated - used;
    used = allocated;
  }
}

const priorCost = rows.fin_inventory_costs.pick({ end_qty: true, end_cents: true, unit: true });
/** 上月月末还有数量或金额（数量 0 挂着等红票的）的库存品（流水全被删掉、这次结存里不出现的从这里补上） */
const priorHeld = rows.fin_inventory_costs.pick({ stock_id: true, stock_name: true, unit: true });
/** 跨期数量差异：上月已结账、期初结存和上月月末数量对不上的差额（期初结存减上月月末），按上月均价计的金额 */
type Drift = { stockId: number; qty: number; cents: number };

/**
 * 期初结存和上月月末数量对不上时的跨期差异（见 openingItems）：上月已结账、月末有数量的按上月均价计价，
 * 否则提示先重做上月。对得上、没有上月成本的是 null。
 */
function driftOf(
  stock: { stockId: number; name: string },
  initial: number,
  prior: z.output<typeof priorCost> | undefined,
  previous: { period: string; closed: boolean },
): Drift | null {
  if (!prior || prior.end_qty === initial) return null;
  if (!prior.end_qty || !previous.closed)
    financeError(
      '库存“' + stock.name + '”的期初数量和 ' + previous.period + ' 月末成本对不上，可能改过已算成本月份的流水。' +
        '请先重做 ' + previous.period + ' 的成本计算（已结账的先反结账）。',
    );
  const qty = initial - prior.end_qty;
  return { stockId: stock.stockId, qty, cents: Math.sign(qty) * proportion(prior.end_cents, Math.abs(qty), prior.end_qty) };
}

/**
 * 各库存品的期初：上月月末成本，启用月用人填的期初成本。期初数量 = start 以前的结存减去跨期补登的流水，
 * 要和上月月末、人填的数量对上。对不上（算完成本以后改过、删过上月及以前的流水）时：上月没结账的提示先重做上月；
 * 已结账的期初照上月月末（和总账接上），差额按上月均价记成这个月的一笔入库（少了是负数），对方科目待处理财产损溢，
 * 记进 drifts。上月月末没有数量、算不出均价的，照旧提示重做。上月月末有数量或金额、流水全被删掉（这次结存里没有）的
 * 库存品也列出来，期初数量按 0，同样按跨期差异处理（数量本来就是 0、挂着等红票金额的没有差异，金额照旧留着）。
 */
function openingItems(db: DatabaseSync, month: Month, late: Movement[], provided: Map<number, Opening>, asOf?: AsOf) {
  const { start, date, previous, exclude } = month;
  /** 跨期补登的流水按库存品合计的数量：期初数量扣掉它们，才能和上月月末对上 */
  const lateQty = new Map<number, number>();
  for (const m of late) lateQty.set(m.stockId, (lateQty.get(m.stockId) ?? 0) + m.quantity);
  const items = new Map<number, Item>(),
    drifts: Drift[] = [];
  const closed = exists(db, "SELECT 1 FROM fin_periods WHERE period=? AND status='closed'", previous);
  const scope = { start, end: date, asOf: asOf?.mark, excludeSources: excludeArrivalMovements(exclude) };
  const balances = financeFacts.stock.balancesBefore(db, scope);
  const listed = new Set(balances.map((b) => b.stockId));
  const vanished = many(db, priorHeld, 'SELECT stock_id,stock_name,unit FROM fin_inventory_costs WHERE period=? AND (end_qty<>0 OR end_cents<>0)', previous)
    .filter((p) => !listed.has(p.stock_id))
    .map((p) => ({
      stockId: p.stock_id, name: p.stock_name, unit: p.unit, quantity: 0,
      kind: stockKindOfUnit(p.unit),
    }));
  for (const stock of [...balances, ...vanished]) {
    const initial = stock.quantity - (lateQty.get(stock.stockId) ?? 0),
      given = provided.get(stock.stockId);
    const prior = one(
      db,
      priorCost,
      'SELECT end_qty,end_cents,unit FROM fin_inventory_costs WHERE period=? AND stock_id=?',
      previous,
      stock.stockId,
    );
    if (given && (given.unit !== stock.unit || given.quantity !== initial)) financeError('库存期初数量或单位不一致。');
    if (prior && prior.unit !== stock.unit) financeError('库存单位与上期成本不一致：' + stock.name + '。');
    const drift = driftOf(stock, initial, prior, { period: previous, closed });
    if (initial && !prior && !given) financeError('缺少库存期初成本：' + stock.name + '，请在“计算成本”窗口填写。');
    if (drift) drifts.push(drift);
    const { qty, cents } = drift ?? { qty: 0, cents: 0 };
    items.set(stock.stockId, {
      stockId: stock.stockId, name: stock.name, kind: stock.kind, unit: stock.unit,
      openingQty: initial - qty, openingCents: prior?.end_cents ?? given?.amount ?? 0,
      inQty: qty, inCents: cents, outQty: 0, outCents: 0, endQty: 0, endCents: 0,
    });
  }
  return { items, drifts };
}

/**
 * 以前月份到货的调差直接进库存金额（跨期调差）；同一批到货的蓝票调差和红票冲减合计后一起分摊。
 * 用上的到货批次记进 consumed，有调差的库存品记进 adjustedStocks。
 */
function earlierAdjustments(
  items: Map<number, Item>,
  adjustments: InvoiceAdjustments,
  scope: { start: string; consumed: Set<number>; adjustedStocks: Set<number> },
) {
  for (const [eventId, event] of adjustments.events) {
    if (event.date >= scope.start) continue;
    scope.consumed.add(eventId);
    const delta = adjustments.delta.get(eventId) ?? 0;
    if (!delta) continue;
    for (const { line, change } of spreadAdjustment(event.snapshot, adjustments.prior.get(eventId) ?? 0, delta)) {
      if (!change) continue;
      const item = line.stockId == null ? undefined : items.get(line.stockId);
      if (!item || item.kind !== stockKinds.raw || item.unit !== line.item?.unit)
        financeError('跨期到票调差缺少对应原材料库存品或单位。');
      item.inCents += change;
      scope.adjustedStocks.add(item.stockId);
    }
  }
}

/** 本月的完工批次（成品完工入库，按完工单），领料成本和完工成本后面再算 */
function productionJobs(moves: Movement[]) {
  const production = new Map<string | null, ProductionJob>();
  for (const m of moves.filter(
    (r) => r.kind === stockKinds.finished && r.origin === 'production' && r.quantity > 0,
  )) {
    if (production.has(m.sourceId)) financeError('完工记录对应多个入库批次，需先核对。');
    production.set(m.sourceId, { materials: 0, qty: m.quantity, unit: m.unit, stockId: m.stockId, cost: 0 });
  }
  return production;
}

/**
 * 冲销流水找原单据（人填了金额的不找）：退回库存的找原流水，扣回成品的找原完工入库，
 * 冲回到货的按这批还挂着的暂估（查不到的照普通出库，要人选对方科目）
 */
function reversalOrigins(db: DatabaseSync, moves: Movement[], manualMap: Map<string, Valuation>, start: string) {
  const reversals = moves.filter((m) => m.origin === 'reversal' && !manualMap.has(m.id));
  const origins = new Map<string, ReversalOrigin | null>();
  /** 冲销完工单扣回的成品，查得到原完工成本的 */
  const completions = new Map<string, CompletionOrigin>();
  /** 撤销或更正冲回到货，查得到原暂估的：流水 → 要冲减的入库金额 */
  const arrivals = new Map<string, number>();
  for (const [id, found] of originsOf(db, reversals, start)) {
    if (found.kind === 'reversal') origins.set(id, found.origin);
    else if (found.kind === 'arrival') {
      if (found.origin !== null) arrivals.set(id, found.origin);
    } else if (found.origin) completions.set(id, found.origin);
  }
  return { origins, completions, arrivals };
}

/** 本月要补进（扣出）库存的退货撤销恢复暂估（restoreParts）：以前的成本计算用过的不再用；结账检查重算时只认那次用过的 */
export function pendingRestores(db: DatabaseSync, end: string, only?: Set<string>) {
  const parts = restoreParts(db, end);
  const applied = parts.length ? appliedKeys(db, parts.map((p) => p.k), null) : new Set<string>();
  return parts.filter((p) => !applied.has(p.k) && (!only || only.has(p.k)));
}
type RestorePart = ReturnType<typeof restoreParts>[number];

/**
 * 采购退货（及冲销）：未到票就退、财务已按暂估单价冲减暂估的（return-estimates.ts），按退掉的暂估金额冲减入库成本；
 * 已到票后才退的只改入库数量，金额由供应商红票体现，避免重复扣成本。退货撤销只加回数量，加回的暂估按恢复凭证的月份
 * 补进库存（restores，见 pendingRestores）。
 * 返回按暂估计过价的库存品：均价和暂估单价的差在出库计价前后结清（成本为负的归零，数量为 0 的转主营业务成本）。
 */
function valueReturns(db: DatabaseSync, items: Map<number, Item>, moves: Movement[], restores: RestorePart[]) {
  const returned = moves.filter((m) => isReturn(m));
  const returnIds = new Set(returned.flatMap((m) => (m.sourceId === null ? [] : [m.sourceId])));
  const returnPrices = returnCosts(db, [...returnIds]);
  const priced = new Set<number>();
  for (const m of returned) {
    const item = items.get(m.stockId);
    if (!item) financeError('采购退货缺少对应的库存品：' + m.date);
    item.inQty += m.quantity;
    const value = m.sourceId === null ? undefined : returnPrices.get(m.sourceId)?.get(m.stockId);
    if (!value || m.quantity > 0) continue;
    item.inCents -= value;
    priced.add(item.stockId);
  }
  for (const p of restores) {
    const item = items.get(p.stockId);
    if (!item) financeError('退货撤销恢复暂估缺少对应的库存品，请核对。');
    item.inCents += p.value;
    priced.add(item.stockId);
  }
  return priced;
}

/** 出库计价前成本成了负数、超出部分转主营业务成本时的结转原因，按这种料怎么成了负数（几样都有时按这里的先后取第一个） */
const negativeReasons = {
  adjusted: '调差后成本为负，超出剩余库存价值的部分转入主营业务成本',
  undone: '撤销到货按暂估冲回后成本为负，超出剩余库存价值的部分转入主营业务成本',
  returned: '未到票按暂估单价退货后成本为负（均价低于暂估单价），超出部分转入主营业务成本',
  completion: '冲销完工单按原完工成本冲回后成本为负，超出剩余库存价值的部分转入主营业务成本',
};

/**
 * 原材料：入库、撤销到货按原暂估冲减（红字入库）、采购退货，调差和退货数量都算进来以后再出库计价
 * （有调差、撤销过到货、未到票按暂估退过货的：成本为负的先归零，数量已是 0 的出库后结清，撤销的到货到过票、等红票的那部分留着）
 */
function valueRaw(
  db: DatabaseSync,
  book: MonthCostBook,
  moves: Movement[],
  s: {
    items: Map<number, Item>;
    adjustedStocks: Set<number>;
    end: string;
    exclude: readonly string[];
    asOf?: AsOf;
    restores: RestorePart[];
  },
) {
  const raw = moves.filter((m) => m.kind === stockKinds.raw);
  const sameRun = (m: Movement) => book.sameRun(m);
  for (const m of raw.filter((m) => m.quantity > 0 && !isReturn(m) && !sameRun(m))) book.inbound(m);
  for (const m of raw.filter((m) => book.isArrivalUndo(m))) book.undoArrival(m);
  const returned = valueReturns(db, s.items, raw, s.restores);
  const settled = new Set([...s.adjustedStocks, ...book.undone, ...returned]);
  book.floorNegative(settled, (stockId) =>
    s.adjustedStocks.has(stockId)
      ? negativeReasons.adjusted
      : book.undone.has(stockId)
        ? negativeReasons.undone
        : negativeReasons.returned,
  );
  for (const m of raw.filter((m) => (m.quantity < 0 && !isReturn(m) && !book.isArrivalUndo(m)) || sameRun(m)))
    if (sameRun(m)) book.reverseOut(m);
    else book.outbound(m);
  const emptied = book.emptied(settled);
  const awaiting = awaitingRed(db, emptied, { end: s.end, exclude: s.exclude, asOf: s.asOf });
  for (const [stockId, cents] of awaitingReturnRed(db, emptied, { end: s.end, asOf: s.asOf }))
    awaiting.set(stockId, (awaiting.get(stockId) ?? 0) + cents);
  book.clearZero(settled, awaiting);
}

const poolRow = z.object({ account_code: rows.fin_entries.shape.account_code, amount: z.number() });
/** 这个月已记账的制造费用和人工（成本计算自己的凭证不算），按科目合计；分摊进完工批次后转出 */
function overheadPools(db: DatabaseSync, period: string) {
  return many(
    db,
    poolRow,
    `SELECT e.account_code,sum((e.debit-e.credit)*(CASE WHEN v.reversal_of IS NULL THEN 1 ELSE -1 END)) AS amount
    FROM fin_entries e JOIN fin_vouchers v ON v.id=e.voucher_id WHERE v.status='posted' AND v.period=?
    AND coalesce(v.module_source,'')<>'costing'
    AND (e.account_code IN ('400102','400103') OR e.account_code LIKE '4101%') GROUP BY e.account_code`,
    period,
  );
}

/** 成品：完工入库、冲销完工单扣回，再出库计价（同原材料，按原成本冲回的库存品出库前后各结清一次） */
function valueFinished(book: MonthCostBook, moves: Movement[], completions: Map<string, CompletionOrigin>) {
  const sameRun = (m: Movement) => book.sameRun(m);
  const finished = moves.filter((m) => m.kind === stockKinds.finished);
  for (const m of finished.filter((m) => m.quantity > 0 && !isReturn(m) && !sameRun(m)))
    book.inbound(m);
  for (const m of finished.filter((m) => completions.has(m.id))) book.undoCompletion(m);
  book.floorNegative(book.valued, () => negativeReasons.completion);
  for (const m of finished.filter(
    (m) => (m.quantity < 0 && !isReturn(m) && !completions.has(m.id)) || sameRun(m),
  ))
    if (sameRun(m)) book.reverseOut(m);
    else book.outbound(m);
  book.clearZero(book.valued, new Map());
}

/**
 * 算一个月的成本，只读不写：本月的流水，加上日期在已算成本月份、上次成本计算以后才补登的流水
 * （跨期补登，计入这个月）。asOf 给结账检查用：只算那次计算时已有的流水和到票调差，看按现在的数重算变没变。
 */
export function computeCosting(
  store: Store,
  period: string,
  openingInput: Opening[],
  valuations: Valuation[],
  asOf?: AsOf,
) {
  const db = store.db;
  const reversed = financeFacts.stock.reversedArrivals(db);
  const exclude = unbookedVoidArrivals(db, reversed);
  const month: Month = { start: period + '-01', date: endOfMonth(period), previous: adjacentPeriod(period, -1), exclude };
  const openingMap = new Map(openingInput.map((r) => [r.stockId, r]));
  const manualMap = new Map(valuations.map((r) => [r.movementId, r]));
  if (openingMap.size !== openingInput.length || manualMap.size !== valuations.length)
    financeError('成本输入存在重复记录。');
  const late = lateMovements(db, period, exclude, asOf?.mark);
  const dates = { from: month.start, to: month.date };
  const scope = { dates, asOf: asOf?.mark, excludeSources: excludeArrivalMovements(exclude) };
  const moves = [...late, ...financeFacts.stock.movements(db, scope)];
  const { items, drifts } = openingItems(db, month, late, openingMap, asOf);
  const mapping = financeTemplate(store, 'inventory');
  // 采购到票调差和红票冲减，凭证已记账、以前的成本计算还没用过的都在这里。
  const adjustments = invoiceAdjustments(db, month.date, asOf?.applied);
  /** 本月有到票调差或红票冲减的库存品；本月实际用上调差的到货批次（它们的调差记为已用） */
  const adjustedStocks = new Set<number>(),
    consumed = new Set<number>();
  earlierAdjustments(items, adjustments, { start: month.start, consumed, adjustedStocks });
  const production = productionJobs(moves);
  const { origins, completions, arrivals } = reversalOrigins(db, moves, manualMap, month.start);
  const arrived = moves.flatMap((m) => (m.origin === 'arrival' && m.sourceId !== null ? [m.sourceId] : []));
  const events = arrivalEvents(db, arrived, reversed);
  const book = new MonthCostBook({
    start: month.start, items, mapping, manualMap, origins, completions, production,
    adjustments, consumed, adjustedStocks, arrivalEvent: (m) => (m.sourceId === null ? undefined : events.get(m.sourceId)), arrivals,
  });
  for (const d of drifts) book.drift(d.stockId, d.cents);
  const restores = pendingRestores(db, month.date, asOf?.applied);
  valueRaw(db, book, moves, { items, adjustedStocks, end: month.date, exclude, asOf, restores });
  for (const [eventId, cents] of adjustments.back) if (consumed.has(eventId)) book.redAfterWaiver(cents);
  const pools = overheadPools(db, period),
    jobs = [...production.values()];
  // 本月完工又本月冲销的那批不参加分摊：完工成本就是领料成本，冲回以后生产成本冲平，费用全分给本月别的完工批次。
  // 本月的完工全被冲销、又有费用的，费用照旧分给这几批，冲销时转入主营业务成本（costing-month.ts 的 undoCompletion）
  const reversedJobs = new Set(moves.flatMap((m) => (completions.get(m.id)?.same ? [production.get(m.sourceId)] : [])));
  const pool = pools.reduce((n, r) => n + r.amount, 0);
  const kept = jobs.filter((j) => !reversedJobs.has(j));
  const sharing = kept.length || !pool ? kept : jobs;
  for (const job of jobs) if (!sharing.includes(job)) job.cost = job.materials;
  allocateOverhead(pool, sharing, readFinanceSettings(db).cost_allocation === 'output');
  for (const job of jobs) {
    book.post(mapping('finished'), job.cost);
    book.post(mapping('material'), -job.materials);
  }
  for (const r of pools) book.post(r.account_code, -r.amount);
  valueFinished(book, moves, completions);
  const entries = [...book.balances]
    .filter(([, amount]) => amount !== 0)
    .map(([code, amount]) => entry(code, Math.max(0, amount), Math.max(0, -amount)));
  for (const item of items.values()) {
    item.endQty = item.openingQty + item.inQty - item.outQty;
    item.endCents = item.openingCents + item.inCents - item.outCents;
  }
  return {
    entries,
    items: [...items.values()],
    sales: book.sales,
    /** 本次用掉的到票调差（b:）、红票冲减（r:）、转成本（w:）和退货撤销恢复暂估（rs:），以后的成本计算不再重复取 */
    applied: [...[...consumed].flatMap((e) => adjustments.keys.get(e) ?? []), ...new Set(restores.map((p) => p.k))],
    /** 每笔出库的成本和对方科目：[流水, 分, 科目]，以后月份冲销时按原成本冲回 */
    issues: [...book.issued].map(([key, x]): CostLink => [key, x.cost, x.counter]),
    /** 每笔完工入库的成本和冲销时的对方科目：[流水, 分, 科目]，以后月份冲销完工单时按原完工成本冲回 */
    receipts: [...book.received].map(([key, cost]): CostLink => [key, cost, mapping('material')]),
    /** 转入主营业务成本的库存余额：数量为 0 仍有余额，或调差后成本为负的超出部分 */
    residuals: book.residuals,
    /** 跨期补登、计入这个月的流水 */
    late: late.map((m) => m.id),
    /** 跨期数量差异（上月已结账，按上月均价计入这个月） */
    drifts,
  };
}
