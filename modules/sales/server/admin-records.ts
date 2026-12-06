import { z } from 'zod';
import { AppError, isSuperMode, toolKit, type Store } from '../../core/server/index.js';
import { exactPriceSchema, FINISHED_UNIT, legacyCents, pageHref } from '../../core/shared/index.js';
import {
  customerSchema, deliverableOrder, displayOrderStatuses, effectiveOrder, normalizeDimensionUnit, orderMetrics, orderSchema,
  orderStatusRules, productMetrics, productSchema, recordStatusActions, salesDimensions, salesSearch,
  type RecordStatusAction, type TrackedOrder,
} from '../shared/index.js';
import type { SalesForAdmin } from './sockets/sales-for-admin.js';
import { sales as records } from './records.js';
import { trackOrders } from './tracked-orders.js';
import {
  customerNames, customerPatchInput, namedVersions, numberedVersions, orderCustomers, orderIdsByStoredNames, productOwners,
} from './read-lookups.js';
import { orderedProductIds } from './products.js';
import { saveBusinessRecord } from './save-record.js';
import { changeOrderStatus } from './order-status.js';
import { orderInRange, orderStatusMatches } from './order-filter.js';
import { shippingProgresses } from '../shared/fulfillment.js';
import { orderViews } from '../shared/order-views.js';
import { orderLinesPriceEdit, productPricePatch, wholeRecordWithout } from './price-edit.js';
const { positive } = toolKit;

/*
 * 客户、产品、订单交给数据管理的记录适配（插座 salesForAdmin 的 recordAdapters，形状见那里）：数据管理页怎么读、搜、存、改价，
 * 助手 records.* 怎么筛、改状态、补全、汇总、按订单算用料张数。数据管理只按适配跑通用的读、筛、存、汇总。
 * 助手的 records.propose_save（人确认过的卡片）存客户、产品、订单和改订单状态，调的就是这里 records 的 save、status：
 * 和页面同一个 saveBusinessRecord、changeOrderStatus。确认卡片凭据由数据管理（执行器）现发、经 save 的 how 交来，这里只转交给保存服务核对。
 */

type Adapters = ReturnType<SalesForAdmin['recordAdapters']>;
type Needs = Parameters<SalesForAdmin['recordAdapters']>[0];
type Entity = 'customers' | 'products' | 'orders';
type How = Parameters<Adapters['managed']['customers']['save']>[1];
type Reviewed = Parameters<Adapters['records']['customers']['save']>[3];
type OrderRow = TrackedOrder & { archived: boolean };

/** 向上取整：先加上“每张产出数 - 1” */
const ROUND_UP = 1n;

const named = (found: readonly { id: number; name: string }[]) => found.map((r) => ({ id: r.id, label: r.name }));
/** 归属（产品、订单的客户）在 parties 里的那几条 */
const ownedBy = (owners: Map<number, number | null>, parties: Set<number>) =>
  [...owners].flatMap(([id, owner]) => (owner !== null && parties.has(owner) ? [id] : []));

/**
 * 人确认过的助手卡片：记成 reviewed-assistant，数据管理（执行器）现发的凭据原样转交给保存服务核对（这里不发，对不上保存服务拒绝）
 */
const reviewedContext = ({ actor, approval }: Reviewed, superAdminMode: boolean) =>
  ({ source: 'reviewed-assistant' as const, approval, operatorId: actor.id, superAdminMode, actor });
/** 数据管理页保存的来源（superAdminMode 总是）：助手卡片同上，数据管理窗口记成 manual-ui */
const saveContext = (how: How) =>
  how.origin === 'management-assistant'
    ? reviewedContext(how, true)
    : { source: 'manual-ui' as const, operatorId: how.actor.id, superAdminMode: true, actor: how.actor };
/** 新建（id 不给）还是改哪条 */
const command = <E extends Entity>(entity: E, id: number | undefined, input: unknown) =>
  id ? { entity, action: 'update' as const, id, input } : { entity, action: 'create' as const, input };

/** 客户、产品、订单的新建或修改（助手卡片，人点了确认以后）：和人工同一个保存服务，一律记 reviewed-assistant，superAdminMode 看办的人 */
const reviewedSave = <E extends Entity>(store: Store, entity: E, id: number | undefined, input: unknown, how: Reviewed) =>
  saveBusinessRecord(store, command(entity, id, input), reviewedContext(how, isSuperMode(how.actor)));

/** 从 from 改成 to 是哪个订单状态动作；不是这四个动作之一返回 null（比如改成生产中） */
function orderStatusAction(from: string, to: string): RecordStatusAction | null {
  for (const action of recordStatusActions) {
    const rule = orderStatusRules[action];
    if (rule.from.includes(from) && rule.to === to) return action;
  }
  return null;
}

/** 订单明细只给了精确单价的，补上旧的“分” */
const withLegacyCents = (line: unknown) =>
  typeof line === 'object' && line !== null && !Array.isArray(line) && 'unitPriceExact' in line && typeof line.unitPriceExact === 'string' &&
  (!('unitPriceCents' in line) || line.unitPriceCents == null)
    ? { ...line, unitPriceCents: legacyCents(exactPriceSchema.parse(line.unitPriceExact.trim())) }
    : line;

/** 订单的精确金额；没有的算没定价（合计就是 null） */
const exactAmount = (r: OrderRow) => r.totalAmountExact ?? null;
/** 订单明细只数合计：明细单位只有“只”（数据库约束），整数直接相加。 */
const orderQuantity = (rows: readonly OrderRow[]) => rows.reduce((n, r) => n + r.lines.reduce((m, l) => m + Number(l.quantity), 0), 0);
/** 订单的总只数和按客户分：只数、单数、金额都只算有效订单（和总金额同一口径）。问“一共多少只、按客户分”时模型直接读，不用翻页自己加。 */
function orderTotals(rows: readonly OrderRow[], { sumMoney }: Needs) {
  const counted = rows.filter(effectiveOrder);
  const customers = new Map<number, OrderRow[]>();
  for (const r of counted) customers.set(r.customerId, [...(customers.get(r.customerId) ?? []), r]);
  return {
    quantity: orderQuantity(counted),
    unit: FINISHED_UNIT,
    byCustomer: [...customers].map(([customerId, list]) => ({
      customerId,
      customerName: list[0].customerName,
      orders: list.length,
      quantity: orderQuantity(list),
      amount: sumMoney(list.map(exactAmount)),
    })),
    quantityDefinition: '筛出来的有效订单（不含待确认、已取消）的明细只数合计',
  };
}
function orderSummary(rows: readonly OrderRow[], needs: Needs) {
  return {
    ...orderMetrics([...rows]),
    byShippingProgress: toolKit.countBy(rows, (r) => r.shippingProgress),
    // 订单金额的口径：有效订单，不含待确认、取消
    amount: needs.sumMoney(rows.filter(effectiveOrder).map(exactAmount)),
    amountDefinition: '有效订单精确金额，不含待确认、取消',
    ...orderTotals(rows, needs),
  };
}

/** records.summarize 的 allocation：哪张订单、每张产出几只、各型号分开取整还是共用 */
const allocationSchema = z.strictObject({
  orderId: positive,
  unitsPerSheet: positive,
  mode: z.enum(['per-product', 'shared']),
});
/** records.summarize 带 allocation：按订单明细和每张产出几只，算各型号独立取整和共用时最少要几张。 */
function allocateSheets(store: Store, allocation: z.output<typeof allocationSchema>) {
  const order = records(store).order(allocation.orderId);
  if (!order) throw new AppError('客户订单不存在。', 404);
  // 订单明细单位只有“只”（数据库约束），按每张产出几只换算张数
  const rate = BigInt(allocation.unitsPerSheet),
    ceil = (n: bigint) => (n + rate - ROUND_UP) / rate;
  const lines = order.lines.map((l) => ({
    orderLineId: l.id,
    productId: l.productId,
    quantity: l.quantity,
    sheets: Number(ceil(BigInt(l.quantity))),
    exactShare:
      String(BigInt(l.quantity) / rate) +
      (BigInt(l.quantity) % rate ? ` + ${BigInt(l.quantity) % rate}/${rate}` : ''),
  }));
  const total = order.lines.reduce((n, l) => n + BigInt(l.quantity), 0n),
    independent = lines.reduce((n, l) => n + l.sheets, 0);
  return {
    orderId: order.id,
    orderVersion: order.version,
    mode: allocation.mode,
    unitsPerSheet: allocation.unitsPerSheet,
    totalPieces: Number(total),
    perProductSheets: independent,
    sharedMinimumSheets: Number(ceil(total)),
    requiredSheets: allocation.mode === 'per-product' ? independent : Number(ceil(total)),
    lines,
    requiresDistribution: allocation.mode === 'shared',
    message:
      allocation.mode === 'shared'
        ? '共享是总需求下界；具体共用型号、领料归属与余料处理仍须有明确业务规则，不能随意把总张数摊给型号。'
        : '各型号独立向上取整，可按各行实际领料量执行。',
  };
}

/** 数据管理页的客户、产品、订单 */
const managed: Adapters['managed'] = {
  customers: {
    inputSchema: customerSchema,
    parse: (input) => customerSchema.parse(input),
    input: (r) => customerSchema.parse(r),
    index: (store) => named(namedVersions(store, 'customers')),
    // 改客户：补丁里没写收货厂区的不带厂区（保存时原样保留）
    save: (store, how, id, input, patch) => saveBusinessRecord(store, command('customers', id, customerPatchInput(input, patch)), saveContext(how)),
  },
  products: {
    inputSchema: productSchema,
    parse: (input) => productSchema.parse(input),
    // 没定客户的产品记录上没有 customerId，补成 null（和新建模板一样），编辑窗才有“客户”这一格可补归属
    input: (r) => productSchema.parse({ ...r, customerId: r.customerId ?? null }),
    // 列表上补“下过单没有”
    shown: (store, found) => {
      const ordered = orderedProductIds(store, found.map((r) => r.id));
      return found.map((r) => ({ ...r, ordered: ordered.has(r.id) }));
    },
    index: (store) => named(namedVersions(store, 'products')),
    byParty: (store, p, all) => ownedBy(productOwners(store, all), p.customers),
    save: (store, how, id, input) =>
      saveBusinessRecord(store, command('products', id, how.confirmDistinct ? { ...input, confirmDistinct: true } : { ...input }), saveContext(how)),
    // 改参考价：补丁的意思见 price-edit.ts 的 priceEdit（整条带回来、只少了精确价的算点名清空）
    edit: (patch, before, input) =>
      'priceCents' in before ? productPricePatch(patch, before, wholeRecordWithout(patch, input, 'priceExact')) : {},
    unitConversion: { unit: normalizeDimensionUnit, convert: salesDimensions.convertDimension },
  },
  orders: {
    inputSchema: orderSchema,
    parse: (input) => orderSchema.parse(input),
    input: (r) => orderSchema.parse(r),
    // 带进度的订单
    read: (store, include, ids) => trackOrders(store, ids ? records(store).ordersByIds(ids, include) : records(store).orders(include)),
    index: (store) => numberedVersions(store).map((r) => ({ id: r.id, label: r.number })),
    byParty: (store, p, all) => ownedBy(orderCustomers(store.db, all), p.customers),
    // 订单上存的客户名和供应方（客户改名后旧名也找得到）
    storedNames: (store, q) => orderIdsByStoredNames(store.db, q),
    party: { of: (r) => r.customerId, names: (store, ids) => customerNames(store.db, ids) },
    save: (store, how, id, input) => saveBusinessRecord(store, command('orders', id, { ...input }), saveContext(how)),
    edit: (patch, before, input) => (Array.isArray(patch.lines) ? { lines: orderLinesPriceEdit(patch.lines, before, input) } : {}),
  },
};

/** 助手 records.* 的客户、产品、订单 */
const assistantRecords = (needs: Needs): Adapters['records'] => ({
  customers: {
    name: '客户',
    record: 'customers',
    link: (row) => pageHref('customers', { record: Number(row.id), archived: row.archived }),
    save: (store, id, input, how) => reviewedSave(store, 'customers', id, input, how),
    // 改客户：补丁里没写收货厂区的不带厂区
    candidate: (merged, patch) => customerPatchInput(merged, patch),
  },
  products: {
    name: '产品',
    record: 'products',
    link: (row) => pageHref('products', { record: Number(row.id), archived: row.archived }),
    // unassigned=true 只看还没定所属客户的产品
    extra: (r, f) => !(f.unassigned && r.customerId != null),
    dependencies: {
      customerId:
        '所属客户（可留空作为通用产品）；从订单或客户语境新建产品时填该客户。下过单且已定客户的产品不能改给别的客户，要给别的客户用请新建一份',
    },
    save: (store, id, input, how) => reviewedSave(store, 'products', id, how.confirmDistinct ? { ...input, confirmDistinct: true } : input, how),
    // 产品改了“分”、精确价没点名或没动：旧的精确价作废，不然它会把新改的分盖掉（精确价优先）；
    // 精确价点名清空、分没动：清空价格，存成没定价（规则见 price-edit.ts 的 priceEdit）
    candidate: (merged, patch, before) => ({ ...merged, ...productPricePatch(patch, before && 'priceCents' in before ? before : null) }),
    metrics: (rows) => productMetrics([...rows]),
  },
  orders: {
    name: '订单',
    record: 'orders',
    link: (row) => pageHref('orders', { order: Number(row.id), archived: row.archived }),
    // 状态和范围的判断和页面订单列表同一份（order-filter.ts），状态只认页面上的叫法（checkStatus 先核对过）；待办是还能送的订单
    specific: (r, f) => ({
      status: orderStatusMatches(r, f.status),
      pending: deliverableOrder(r),
      inView: orderInRange(r, { view: f.view === 'all' ? undefined : f.view, start: f.start, end: f.end, retainPending: !!f.months && f.view === 'current' }),
    }),
    statuses: displayOrderStatuses,
    // 订单状态只收页面上的叫法：写错了直接说清楚并列出能用的，不悄悄查出 0 条，也不按字眼猜成别的状态
    checkStatus: (status) => {
      if (!displayOrderStatuses.some((s) => s === status))
        throw new AppError('订单状态没有“' + status + '”。可用的状态：' + displayOrderStatuses.join('、') + '；按发货进度筛选请用 shippingProgress。');
    },
    // 改状态调状态动作（order-status.ts），和订单详情里的“确认 / 退回 / 取消 / 恢复”同一个服务
    status: {
      current: (store, id) => {
        const order = records(store).order(id, true);
        return order && { from: order.status, version: order.version };
      },
      change: (from, to) => {
        const action = orderStatusAction(from, to);
        return action && ((store, id, raw, actor) => changeOrderStatus(store, id, action, raw, actor));
      },
    },
    save: (store, id, input, how) => reviewedSave(store, 'orders', id, input, how),
    // 明细原样交给订单结构核对：不是对象的行（null、文字）在那里被拒收，不在这里滤掉
    candidate: (merged) => (Array.isArray(merged.lines) ? { ...merged, lines: merged.lines.map(withLegacyCents) } : merged),
    // 已发货（有发出的明细）的标高风险
    highRisk: (before, input) =>
      (!!before && (before.lines.some((l) => Number(l.shippedQuantity) > 0) || before.status === '已发货')) || input.status === '已发货',
    metrics: (rows) => orderSummary(rows, needs),
  },
});

/** 插座 salesForAdmin 的 recordAdapters：needs 是数据管理给的（金额合计的算法归采购库存） */
export const salesRecordAdapters: SalesForAdmin['recordAdapters'] = (needs) => ({
  managed,
  records: assistantRecords(needs),
  filters: { searchMax: salesSearch.SEARCH_MAX_LENGTH, shippingProgresses, orderViews },
  allocation: { schema: allocationSchema, allocate: allocateSheets },
});
