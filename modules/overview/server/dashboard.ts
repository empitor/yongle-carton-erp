import { purchaseDisplay } from '../../operations/shared/index.js';
import { registries } from '../../core/server/index.js';
import { salesReads, salesForOverview } from '../../sales/server/index.js';
import { z } from 'zod';
import { storedData, type Store } from '../../core/server/index.js';
import { flowForOverview } from '../../flow/server/index.js';
import { buildWorkbench } from './workbench.js';
import { dateSchema, pageHref, today } from '../../core/shared/index.js';
import { displayOrderStatuses, orderDisplayStatus, type TrackedOrder, deliverableOrder, effectiveOrder } from '../../sales/shared/index.js';
import type { Dashboard } from '../shared/index.js';
import { sumMoney } from '../../operations/shared/index.js';
import { quantityString } from '../../core/shared/index.js';
import { operationsForOverview } from '../../operations/server/index.js';
import type { MovementView, PurchaseView, StockItemView } from '../../operations/shared/index.js';
import type { UnitBalance } from '../shared/index.js';
import { orderMetrics, productMetrics } from '../../sales/shared/index.js';
import { pendingPurchase } from '../../operations/shared/index.js';
import { periodOrders, periodPurchases, type DateRange } from './period-records.js';

registries.operationLabels.register('业务总览', {
  resources: [['/business', '业务总览'], ['/dashboard', '经营概览']],
});

/**
 * 经营概况：按订单的筛选条件和统计日期算。只给人看：内容读不出来的记录略过不算、待记出错记录
 * （core 的 storedData.skipUnreadable），页面上不提示，由接口记进出错记录（workbench-router.ts）
 */
export function orderDashboard(store: Store, query: Record<string, unknown>) {
  const range = z.object({ start: dateSchema.optional(), end: dateSchema.optional() }).parse(query);
  // 页面不显示工作台统计，只有助手 overview.get 需要；这里不算，首页少卡几秒。
  // 所选日期的统计算上这段时间里已归档的订单（只按日期圈出来读），实时的待办只数没归档的
  return storedData.skipUnreadable(store.db, () => {
    const { rows, archivedIds } = periodOrders(store, query);
    return buildDashboard(store, rows, range, undefined, { workbench: false, archivedOrders: archivedIds });
  });
}

type Overview = Dashboard['overview'];

/** 首页“最近”几栏各列几条：订单、采购单、库存流水，合起来的动态最多几条 */
const RECENT_ORDERS = 6;
const RECENT_PURCHASES = 5;
const RECENT_MOVEMENTS = 8;
const ACTIVITY_LIMIT = 12;

/**
 * 区间内有效送货单、到货单的金额，按单据日期：只算已确认的（撤销的、被更正替代的不算），按单据上的单价、不另加税；
 * 和财务月度台账的理论收入、理论支出同一处算（单据流转的 documentValueCents）。算不出金额的（缺单价、数量或尺寸）不计入合计，只计张数。
 */
function documentAmounts(store: Store, kind: 'delivery' | 'arrival', range: DateRange) {
  let cents = 0,
    uncomputed = 0;
  for (const { value } of flowForOverview.confirmedFacts(store, kind, range)) {
    if ('cents' in value) cents += value.cents;
    else uncomputed++;
  }
  return { cents, uncomputed };
}

/** 按单位合计数量（同一单位的几样货加在一起，记有几样） */
function unitBalances<T extends { unit: string }>(list: readonly T[], quantity: (item: T) => number): UnitBalance[] {
  const groups = new Map<string, { unit: string; quantity: number; itemCount: number }>();
  for (const item of list) {
    const group = groups.get(item.unit) || { unit: item.unit, quantity: 0, itemCount: 0 };
    group.quantity += quantity(item);
    group.itemCount++;
    groups.set(item.unit, group);
  }
  return [...groups.values()]
    .sort((a, b) => a.unit.localeCompare(b.unit, 'zh-CN'))
    .map((g) => ({ unit: g.unit, quantity: quantityString(g.quantity), itemCount: g.itemCount }));
}

/**
 * 最近的库存流水，取 RECENT_MOVEMENTS 条：内容读不出来的库存品的流水不列（记出错记录），照样列满。
 * 已知读不出来的库存品在 SQL 里排除；这一回又碰上新的，按新名单重取（core 的 storedData.readablePage）
 */
function recentMovements(ops: ReturnType<typeof operationsForOverview.stock>, range: DateRange) {
  const query = { start: range.start, end: range.end };
  return storedData.readablePage(
    () => ops.views.skippedItems(),
    (withoutItems) => ops.views.movements(query, { limit: RECENT_MOVEMENTS, withoutItems }),
  );
}

/** 下单日期新的在前，同一天编号大的在前，取前几条 */
function newestFirst<T extends { orderDate: string; id: number }>(list: readonly T[], limit: number) {
  return [...list].sort((a, b) => b.orderDate.localeCompare(a.orderDate) || b.id - a.id).slice(0, limit);
}

/** 最近动态：最近的订单、采购单、库存流水合在一起，日期新的在前 */
function recentActivity(orders: TrackedOrder[], purchases: PurchaseView[], movements: MovementView[]): Overview['activity'] {
  return [
    ...orders.map((o) => ({
      id: 'order-' + o.id,
      date: o.orderDate,
      title: o.number,
      // 部分发货已经在状态里，不再重复发货进度。
      detail: [o.customerName, orderDisplayStatus(o), orderDisplayStatus(o) === '部分发货' ? '' : o.shippingProgress]
        .filter(Boolean)
        .join(' · '),
      target: pageHref('orders', { order: o.id }),
      category: '订单',
      recordedAt: o.createdAt,
    })),
    ...purchases.map((p) => ({
      id: 'purchase-' + p.id,
      date: p.orderDate,
      title: p.number,
      detail: p.supplierName + ' · ' + purchaseDisplay.purchaseState(p),
      target: pageHref('purchases', { record: p.id }),
      category: '采购单',
      recordedAt: p.createdAt,
    })),
    ...movements.map((m) => ({
      id: 'move-' + m.id,
      date: String(m.date),
      title: m.itemName,
      detail: m.direction + m.delta + ' ' + m.unit + ' · ' + m.actor_name,
      target: pageHref('warehouse', { kind: m.kind, flow: true }),
      category: '库存流水',
      recordedAt: String(m.created_at),
    })),
  ]
    .sort((a, b) => b.date.localeCompare(a.date) || b.recordedAt.localeCompare(a.recordedAt) || b.id.localeCompare(a.id))
    .slice(0, ACTIVITY_LIMIT)
    .map(({ recordedAt: _recordedAt, ...event }) => event);
}

/** 订单概况：区间里的（含几张已归档的）、全部没归档的待办和逾期，以及算作历史的（open 来自 salesForOverview.openOrderCounts） */
function orderOverview(
  inRange: TrackedOrder[],
  open: { pending: number; overdue: number; history: number },
  date: string,
  archived: number,
): Overview['orders'] {
  return {
    total: inRange.length,
    archived,
    pendingInRange: orderMetrics(inRange, date).pending,
    pendingAll: open.pending,
    overdueAll: open.overdue,
    history: open.history,
  };
}

/** 采购概况：区间里的张数（含几张已归档的）、金额、到货金额，全部没到齐的还差多少（current 含全部没归档、没到齐的） */
function purchaseOverview(
  purchases: { current: PurchaseView[]; inRange: PurchaseView[]; recent: PurchaseView[] },
  arrivals: { cents: number; uncomputed: number },
  archived: number,
): Overview['purchases'] {
  const { current, inRange, recent } = purchases;
  const priced = inRange.filter((p) => p.status !== '已取消' && p.totalAmount !== null);
  return {
    total: inRange.length,
    archived,
    pending: inRange.filter(pendingPurchase).length,
    pendingAll: current.filter(pendingPurchase).length,
    unknownPrices: inRange.filter((p) => p.status !== '已取消' && p.totalAmount === null).length,
    amount: sumMoney(priced.map((p) => p.totalAmount)) || '0',
    arrivedCents: arrivals.cents,
    arrivalUncomputed: arrivals.uncomputed,
    outstanding: unitBalances(
      current
        .filter(pendingPurchase)
        .flatMap((p) => p.lines)
        .filter((l) => l.remainingUnits > 0),
      (l) => l.remainingUnits,
    ),
    recent,
  };
}

/** 库存概况：原材料、成品按单位的结存，各有几样，结存是零的几样 */
function inventoryOverview(items: StockItemView[]): Overview['inventory'] {
  const raw = items.filter((i) => i.kind === 'raw'),
    finished = items.filter((i) => i.kind === 'finished');
  return {
    raw: unitBalances(raw, (i) => i.balanceUnits),
    finished: unitBalances(finished, (i) => i.balanceUnits),
    rawCount: raw.length,
    finishedCount: finished.length,
    zeroCount: items.filter((i) => i.balanceUnits === 0).length,
  };
}

/** 区间里有效的订单（不算待确认、已取消）的数量、金额、估算成本和利润、按状态的张数（各含几张已归档的） */
function orderFigures(rows: TrackedOrder[], date: string, archived: (o: TrackedOrder) => boolean) {
  const valid = rows.filter(effectiveOrder),
    costed = valid.filter((o) => o.costCents !== null);
  const sum = (items: TrackedOrder[], key: 'totalCents' | 'costCents') => items.reduce((n, o) => n + (o[key] || 0), 0);
  return {
    count: valid.length,
    amountCents: sum(valid, 'totalCents'),
    estimatedCostCents: sum(costed, 'costCents'),
    estimatedProfitCents: sum(costed, 'totalCents') - sum(costed, 'costCents'),
    costedCount: costed.length,
    uncostedCount: valid.length - costed.length,
    overdueCount: valid.filter((o) => deliverableOrder(o) && o.deliveryDate < date).length,
    byStatus: displayOrderStatuses.map((status) => {
      const same = rows.filter((o) => orderDisplayStatus(o) === status);
      return { status, count: same.length, archived: same.filter(archived).length };
    }),
  };
}

/**
 * 首页数据。工作台汇总首页页面不显示、AI 概览要用：不需要时传 options.workbench=false 跳过计算，
 * 不传时照旧计算。调用方已读过订单的归档编号（periodOrders 交出的）用 options.archivedOrders 传入，不再读一遍。
 * rows 是筛好的这段时间的订单，可以带这段时间里已归档的（period-records.ts 的 periodOrders）：
 * 所选日期的统计（订单数、金额、状态分布、采购单数、采购金额、送货和到货金额）算上已归档的，归档只是把办完的收起来，
 * 张数里含几张已归档的另外报（点进去的列表不列已归档的）；最近的订单、采购单和实时的待完成、待到货、历史订单数不带已归档的。
 */
export function buildDashboard(
  store: Store,
  rows: TrackedOrder[],
  range: DateRange,
  date = today(),
  options: { workbench?: boolean; archivedOrders?: ReadonlySet<number> } = {},
): Dashboard {
  const archivedOrders = options.archivedOrders ?? store.archivedIds('orders'),
    archived = (o: TrackedOrder) => archivedOrders.has(o.id);
  const ops = operationsForOverview.stock(store),
    periodPurchase = periodPurchases(store, range);
  const inRange = (value: string) => (!range.start || value >= range.start) && (!range.end || value <= range.end);
  const currentPurchases = periodPurchase.current.filter((p) => inRange(p.orderDate)),
    purchases = [...currentPurchases, ...periodPurchase.archived];
  const deliveries = documentAmounts(store, 'delivery', range);
  const movements = recentMovements(ops, range);
  const recentOrders = newestFirst(rows.filter((o) => !archived(o)), RECENT_ORDERS),
    recentPurchases = newestFirst(currentPurchases, RECENT_PURCHASES);
  const products = salesReads.records(store).products();
  return {
    ...orderFigures(rows, date, archived),
    deliveredCents: deliveries.cents,
    deliveryUncomputed: deliveries.uncomputed,
    recentOrders,
    overview: {
      ...(options.workbench === false ? {} : { workbench: buildWorkbench(store, date) }),
      range: { start: range.start || null, end: range.end || null },
      orders: orderOverview(rows, salesForOverview.openOrderCounts(store, date, archivedOrders), date, rows.filter(archived).length),
      purchases: purchaseOverview(
        { current: periodPurchase.current, inRange: purchases, recent: recentPurchases },
        documentAmounts(store, 'arrival', range),
        periodPurchase.archived.length,
      ),
      inventory: inventoryOverview(ops.views.items()),
      products: { total: products.length, incomplete: productMetrics(products).incomplete },
      movements,
      activity: recentActivity(recentOrders, recentPurchases, movements),
    },
  };
}
