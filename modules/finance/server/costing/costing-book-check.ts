/**
 * 库存和账面价值对比（系统体检 system.check 用，只读只报，不修数据）：拿最近一个算过成本的月份 P 比三样。
 * - 数量（bookQuantity）：成本表各库存品 P 月末数量，和按那次成本计算的时间点算到 P 月底的流水结存比；
 *   对不上的是算完成本以后改过、删过 P 月及以前的流水（之后才补登的不算，它们按口径计入下个月）。
 *   P 没结账的要重做 P 的成本；已结账的下个月算成本时按跨期差异记进待处理财产损溢（costing-compute.ts 的 driftOf）。
 * - 金额（bookValue）：成本表原材料、库存商品的期末金额合计，和总账原材料、库存商品科目（连下级）到 P 月底的余额比；
 *   算完成本以后才记账的到票调差、红票、退货撤销恢复暂估（下个月的成本才计入），和转了成本以后才来的红票（下个月转回）
 *   先扣掉，还差才报。P 月及以前还有没记账的凭证记了存货科目时不比金额，记在 bookUnfinished。
 * - 怪数（bookOddities）：数量为 0 还有金额、金额为负、数量为负的库存品。
 * 那次成本计算的明细读不出来时不让体检失败：成本表各行改从成本明细表读，数量按现在的流水比（算完成本以后补登的也会算进来），
 * 原因记在 bookUnfinished。
 * 财务没启用、还没算过成本的什么都不报。每项交出全部说法，和单据流转的库存数量核对（inventory-check.ts）一样，
 * 只列前几条、另给总数由体检统一做。
 */
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type { Store } from '../../../core/server/index.js';
import { count, exists, many, one } from '../../../core/server/index.js';
import { centsText, quantityString } from '../../../core/shared/index.js';
import { rows } from '../../schema/rows.js';
import { financeFacts } from '../../../finance-facts/server/index.js';
import { readFinanceSettings } from '../base/settings.js';
import { financeTemplate } from '../base/template.js';
import { adjacentPeriod, endOfMonth } from '../base/periods.js';
import { readOrSkip } from '../base/unreadable.js';
import { excludeArrivalMovements, unbookedVoidArrivals } from './costing-arrivals.js';
import { invoiceAdjustments } from './costing-invoice-adjust.js';
import { pendingRestores, stockKindOfUnit } from './costing-compute.js';
import { markOf, readCostingDetails } from './costing-details.js';

const stockKinds = financeFacts.stock.kinds();
/** 比哪几种存货：库存品种类、记账模板 inventory 里对应的键、说法 */
const compared = [
  { kind: stockKinds.raw, field: 'raw', name: '原材料' },
  { kind: stockKinds.finished, field: 'finished', name: '库存商品' },
] as const;

const balanceRow = z.object({ balance: z.number() });
/** 总账一个科目（连下级）到 period 月底的余额（分）：启用期初加已记账的分录，红字凭证按负数算 */
function ledgerBalance(db: DatabaseSync, account: string, period: string) {
  const found = one(
    db,
    balanceRow,
    `SELECT coalesce((SELECT sum(debit-credit) FROM fin_opening WHERE auxiliary_id IS NULL AND account_code LIKE ?1||'%'),0)
      + coalesce((SELECT sum((e.debit-e.credit)*(CASE WHEN v.reversal_of IS NULL THEN 1 ELSE -1 END))
        FROM fin_entries e JOIN fin_vouchers v ON v.id=e.voucher_id
        WHERE v.status='posted' AND v.period<=?2 AND e.account_code LIKE ?1||'%'),0) AS balance`,
    account,
    period,
  );
  return found?.balance ?? 0;
}

/** period 月及以前还没记账（也没作废）、记了这几个科目的凭证张数 */
function unpostedVouchers(db: DatabaseSync, accounts: string[], period: string) {
  return count(
    db,
    `SELECT count(DISTINCT v.id) FROM fin_vouchers v JOIN fin_entries e ON e.voucher_id=v.id
      WHERE v.status NOT IN ('posted','void') AND v.period<=?
      AND EXISTS(SELECT 1 FROM json_each(?) a WHERE e.account_code LIKE a.value||'%')`,
    period,
    JSON.stringify(accounts),
  );
}

const latestJob = rows.fin_period_jobs.pick({ period: true, details: true });
const costRow = rows.fin_inventory_costs.pick({ stock_id: true, stock_name: true, unit: true, end_qty: true, end_cents: true });
/** 成本表一行：库存品、种类、单位、月末数量金额 */
type BookRow = { stockId: number; name: string; kind: string; unit: string; endQty: number; endCents: number };

/** 那次成本计算的明细（读不出来是 null，记一次出错记录）和成本表各行（明细读不出来时从成本明细表读） */
function costedMonth(db: DatabaseSync, job: { period: string; details: string }) {
  const record = { kind: 'fin_period_jobs', id: job.period, number: null, content: job.details, label: job.period + ' 的成本计算明细' };
  const details = readOrSkip(db, record, () => readCostingDetails(job));
  const table = (): BookRow[] =>
    many(db, costRow, 'SELECT stock_id,stock_name,unit,end_qty,end_cents FROM fin_inventory_costs WHERE period=?', job.period).map(
      (r) => ({
        stockId: r.stock_id, name: r.stock_name, unit: r.unit, endQty: r.end_qty, endCents: r.end_cents,
        kind: stockKindOfUnit(r.unit),
      }),
    );
  return { details, rows: details ? details.rows : table() };
}

/** 成本表和流水结存数量对不上的库存品，说法按 P 结没结账分开 */
function quantityGaps(db: DatabaseSync, period: string, booked: BookRow[], mark: ReturnType<typeof markOf> | undefined) {
  const exclude = unbookedVoidArrivals(db, financeFacts.stock.reversedArrivals(db));
  const actual = new Map(
    financeFacts.stock
      .balancesBefore(db, {
        start: adjacentPeriod(period, 1) + '-01',
        end: endOfMonth(period),
        asOf: mark,
        excludeSources: excludeArrivalMovements(exclude),
      })
      .map((b) => [b.stockId, b]),
  );
  const closed = exists(db, "SELECT 1 FROM fin_periods WHERE period=? AND status='closed'", period);
  const fix = closed
    ? period + ' 已结账，下个月算成本时按跨期差异记进待处理财产损溢'
    : '要重做 ' + period + ' 的成本';
  const byStock = new Map(booked.map((r) => [r.stockId, r]));
  return [...new Set([...byStock.keys(), ...actual.keys()])].flatMap((stockId) => {
    const book = byStock.get(stockId),
      stock = actual.get(stockId);
    const bookQty = book?.endQty ?? 0,
      stockQty = stock?.quantity ?? 0;
    if (bookQty === stockQty) return [];
    const unit = book?.unit ?? stock?.unit ?? '';
    return [
      (book?.name ?? stock?.name) + '：成本表 ' + period + ' 月末 ' + qty(bookQty, unit) + '，按流水算是 ' + qty(stockQty, unit) +
        '（算完成本以后改过或删过流水，' + fix + '）',
    ];
  });
}

const qty = (units: number, unit: string) => quantityString(units) + ' ' + unit;

/** 数量为负、金额为负、数量为 0 还有金额的库存品 */
const oddities = (period: string, booked: BookRow[]) =>
  booked.flatMap((r) => {
    if (r.endQty < 0) return [r.name + '：成本表 ' + period + ' 月末数量为负（' + qty(r.endQty, r.unit) + '）'];
    if (r.endCents < 0) return [r.name + '：成本表 ' + period + ' 月末金额为负（' + centsText(r.endCents) + ' 元）'];
    if (r.endQty === 0 && r.endCents !== 0)
      return [r.name + '：成本表 ' + period + ' 月末数量为 0 还有 ' + centsText(r.endCents) + ' 元（撤销的到货、已到票后退的货在等红票时是正常的）'];
    return [];
  });

/**
 * 算完成本以后才记账、下个月的成本才计入的（分，只落在原材料上）：到票调差和红票冲减，减去转了成本以后才来的红票
 * （下个月借原材料转回），加上退货撤销恢复暂估
 */
function pendingRaw(db: DatabaseSync, period: string) {
  const end = endOfMonth(period);
  const adjustments = invoiceAdjustments(db, end);
  const sum = (m: Map<number, number>) => [...m.values()].reduce((n, x) => n + x, 0);
  return sum(adjustments.delta) - sum(adjustments.back) + pendingRestores(db, end).reduce((n, p) => n + p.value, 0);
}

/** 成本表和总账存货科目的金额差 */
function valueGaps(store: Store, period: string, booked: BookRow[]) {
  const mapping = financeTemplate(store, 'inventory');
  const pending = pendingRaw(store.db, period);
  return compared.flatMap((c) => {
    const account = mapping(c.field);
    const book = booked.filter((r) => r.kind === c.kind).reduce((n, r) => n + r.endCents, 0);
    const ledger = ledgerBalance(store.db, account, period);
    const explained = c.kind === stockKinds.raw ? pending : 0;
    if (ledger - book - explained === 0) return [];
    return [
      c.name + '（' + account + '）：总账 ' + period + ' 月末 ' + centsText(ledger) + ' 元，成本表 ' + centsText(book) + ' 元，差 ' +
        centsText(ledger - book) + ' 元' +
        (explained ? '（其中 ' + centsText(explained) + ' 元是算完成本以后才记账的调差、红票或恢复暂估，下个月计入）' : ''),
    ];
  });
}

/** 库存和账面价值对比：数量、金额、怪数三项，加上没比全的原因（bookUnfinished） */
export function inventoryBookCheck(store: Store) {
  const db = store.db;
  const none: string[] = [];
  const empty = { bookQuantity: none, bookValue: none, bookOddities: none, bookUnfinished: none };
  if (!readFinanceSettings(db).start_period) return empty;
  const job = one(db, latestJob, "SELECT period,details FROM fin_period_jobs WHERE kind='costing' ORDER BY period DESC LIMIT 1");
  if (!job) return empty;
  const period = job.period;
  const { details, rows: booked } = costedMonth(db, job);
  const unfinished: string[] = details
    ? []
    : [period + ' 的成本计算明细读不出来，数量按现在的流水比（算完成本以后补登的也算进差异），请联系维护人员查看出错记录'];
  const accounts = compared.map((c) => financeTemplate(store, 'inventory')(c.field));
  const unposted = unpostedVouchers(db, accounts, period);
  if (unposted)
    unfinished.push(period + ' 月及以前还有 ' + unposted + ' 张没记账的凭证记了存货科目，库存和账面金额等记账以后再比');
  return {
    bookQuantity: quantityGaps(db, period, booked, details ? markOf(details) : undefined),
    bookValue: unposted ? [] : valueGaps(store, period, booked),
    bookOddities: oddities(period, booked),
    bookUnfinished: unfinished,
  };
}
