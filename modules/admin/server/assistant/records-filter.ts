import {
  matchesPurchase, operationsSharedForAssistant, purchaseDisplay, pendingPurchase, purchaseBusinessStatuses, stockKind,
} from '../../../operations/shared/index.js';
// 只管：records.search、records.summarize 的筛选——能用的筛选键（给模型看的参数结构和执行时的校验同一份），
// 和按筛选条件挑记录：各模块共用的条件读记录上的字段，订单、采购单、单据各自的状态、待办、日期范围用各自的类型。
import { z } from 'zod';
import { type Actor } from '../../../core/server/index.js';
import { ISO_DATE_LENGTH, dateSchema } from '../../../core/shared/index.js';
import {
  deliverableOrder, displayOrderStatuses, salesSearch,
} from '../../../sales/shared/index.js';
import { salesForAdmin } from '../../../sales/server/index.js';
import type { Store } from '../../../core/server/index.js';
import type { FlowKind } from '../../../flow/shared/index.js';
import { flowForAdmin } from '../../../flow/server/index.js';
import { fieldList, isFields, type Fields } from './context.js';
import { stockKindOf } from '../../shared/record-modules.js';
import { recordRows, type Module, type ModuleRows } from './record-rows.js';
import { toolKit } from '../../../core/server/index.js';
const { MONTHS_MAX, positive } = toolKit;

/** 状态叫法最多几个字（按单号、名称、规格找的字和列表筛选同一个上限 SEARCH_MAX_LENGTH） */
const STATUS_MAX_CHARS = 40;
/** 采购单状态的页面叫法（operations 出口的同一份；参数说明和写错时的报错都列这几种） */
export const purchaseStatusLabels = purchaseDisplay.purchaseStatusOptions.map(([, label]) => label);
/** 查哪些记录：没归档的、已归档的、全部（records.get 也用） */
export const recordLifecycles = ['active', 'archived', 'all'] as const;

/**
 * 查记录、汇总能用的筛选键：给模型看的参数结构和执行时的校验用同一份，写错键时报错里列出能用的，不接受别名。
 * 按单号、名称、规格找都用 q。
 */
const filterShape = {
  q: z.string().max(salesSearch.SEARCH_MAX_LENGTH).optional(),
  customerId: positive.optional(),
  unassigned: z.boolean().optional().describe('产品专用：只看还没定所属客户的产品'),
  supplierId: positive.optional(),
  productId: positive.optional(),
  stockId: positive.optional(),
  status: z
    .string()
    .max(STATUS_MAX_CHARS)
    .optional()
    .describe('状态，用页面上的叫法。订单可选：' + displayOrderStatuses.join('、') + '；采购单可选：' + purchaseStatusLabels.join('、')),
  businessStatus: z.enum(purchaseBusinessStatuses).optional(),
  arrivalProgress: z.enum(purchaseDisplay.arrivalProgresses).optional(),
  shippingProgress: z.enum(salesForAdmin.shippingProgresses).optional(),
  pending: z.boolean().optional(),
  start: dateSchema.optional(),
  end: dateSchema.optional(),
  months: z.number().int().min(1).max(MONTHS_MAX).optional(),
  archived: z.boolean().optional(),
  lifecycle: z.enum(recordLifecycles).optional(),
  view: z.enum([...salesForAdmin.orderViews, 'all']).optional(),
  kind: z.enum(stockKind.values).optional(),
  direction: z.enum(operationsSharedForAssistant.movementDirections).optional(),
};
export const FILTER_KEYS_HINT = '能用的筛选键：' + Object.keys(filterShape).join('、') + '；按单号、名称、规格找用 q，日期用 start、end。';
export const filterSchema = z.strictObject(filterShape, {
  error: (issue) =>
    issue.code === 'unrecognized_keys' ? '筛选条件里没有“' + issue.keys.join('、') + '”。' + FILTER_KEYS_HINT : undefined,
});
export type RecordFilters = z.output<typeof filterSchema>;

/** 各模块共用的条件按字段名读记录（Fields：模块不同，字段不同） */
const text = (v: unknown) => (typeof v === 'string' ? v : '');

/** 各模块的判断：状态合不合（没给状态的不看它）、待办（null 用通用的）、日期范围（null 用通用的） */
type Specific = { status: boolean; pending: boolean | null; inView: boolean | null };
/** 通用的状态比法：记录上的状态、发货进度、到货进度、采购业务状态有一个是这个字就算 */
const statusFields = (r: Fields, status: string) =>
  r.status === status || r.shippingProgress === status || r.arrivalProgress === status || r.businessStatus === status;
const generic = (r: Fields, f: RecordFilters): Specific => ({ status: !!f.status && statusFields(r, f.status), pending: null, inView: null });
/** 筛选的现场：模块、筛选条件、按所属产品或采购单关联出来的库存品编号（没有是 null） */
export type FilterScope = { module: Module; f: RecordFilters; partyIds: Set<number> | null };

const isInventory = (module: Module) => !!stockKindOf(module);

/** 按单号、名称、规格找：这些字段和明细里的品名、规格、备注拼起来，含这个字就算 */
function textMatch(r: Fields, q: string) {
  if (!q) return true;
  const lines = fieldList(r.lines).map((l) => {
    const item = isFields(l.item) ? l.item : undefined;
    return [l.productName, l.name, l.specification, l.notes, item?.name, item?.specification, item?.material, item?.flute].join(' ');
  });
  const fields = [r.name, r.productName, r.itemName, r.itemSpecification, r.purchaseNumber, r.customerOrderNumber, r.flowNumber, r.actor_name];
  return [...fields, r.number, r.customerName, r.supplierName, r.notes, r.specification, r.material, r.flute, ...lines]
    .join(' ')
    .toLowerCase()
    .includes(q);
}
/** 客户、供应商：库存品按所属产品或采购单关联出来，别的看记录上的编号；产品支持 unassigned=true 只看没定客户的 */
function partyMatch(r: Fields, s: FilterScope) {
  const { f, partyIds, module } = s;
  if (partyIds) return partyIds.has(Number(r.id));
  if (module === 'products' && f.unassigned && r.customerId != null) return false;
  const customerIds = Array.isArray(r.customerIds) ? r.customerIds : [];
  return (
    (!f.customerId || r.customerId === f.customerId || customerIds.includes(f.customerId)) &&
    (!f.supplierId || r.supplierId === f.supplierId)
  );
}
function stockMatch(r: Fields, s: FilterScope) {
  const { f, module } = s;
  if (!f.stockId) return true;
  if (isInventory(module)) return r.id === f.stockId;
  if (module === 'movements') return Number(r.item_id) === f.stockId;
  return (
    r.finishedStockId === f.stockId ||
    fieldList(r.lines).some((l) => l.stockId === f.stockId) ||
    fieldList(r.materials).some((m) => m.stockId === f.stockId)
  );
}
const statusMatch = (f: RecordFilters, specific: Specific) => !f.status || specific.status;
function pendingMatch(r: Fields, f: RecordFilters, specific: Specific) {
  if (!f.pending) return true;
  if (specific.pending !== null) return specific.pending;
  return r.status === 'draft' || (r.status === 'confirmed' && r.kind === 'task' && Number(r.completed || 0) < Number(r.quantity));
}
/** 日期范围：库存余额不受日期筛选；订单按它自己的视图，别的按单据日期或创建日期 */
function dateMatch(r: Fields, s: FilterScope, specific: Specific) {
  if (isInventory(s.module)) return true;
  if (specific.inView !== null) return specific.inView;
  const { f } = s,
    date = text(r.orderDate) || text(r.date) || String(r.createdAt || '').slice(0, ISO_DATE_LENGTH);
  return (!f.start || date >= f.start) && (!f.end || date <= f.end);
}
function fieldMatch(r: Fields, f: RecordFilters) {
  return (
    (!f.businessStatus || r.businessStatus === f.businessStatus) &&
    (!f.arrivalProgress || r.arrivalProgress === f.arrivalProgress) &&
    (!f.shippingProgress || r.shippingProgress === f.shippingProgress) &&
    (f.lifecycle !== 'archived' || !!r.archived) &&
    (f.lifecycle !== 'active' || !r.archived) &&
    (!f.kind || r.kind === f.kind) &&
    (!f.direction || (f.direction === 'in' ? Number(r.delta_units) > 0 : Number(r.delta_units) < 0)) &&
    (!f.productId || r.productId === f.productId || fieldList(r.lines).some((l) => l.productId === f.productId))
  );
}
function rowMatches(r: Fields, s: FilterScope, specific: Specific) {
  return (
    fieldMatch(r, s.f) &&
    textMatch(r, (s.f.q || '').toLowerCase()) &&
    partyMatch(r, s) &&
    stockMatch(r, s) &&
    statusMatch(s.f, specific) &&
    pendingMatch(r, s.f, specific) &&
    dateMatch(r, s, specific)
  );
}

/**
 * 订单：状态和范围的判断和页面订单列表同一份（modules/sales/shared/order-filter.ts），状态只认页面上的叫法
 * （records-read.ts 先核对过）；待办是还能送的订单
 */
function orderSpecific(r: ModuleRows['orders'][number], f: RecordFilters): Specific {
  return {
    status: salesForAdmin.orderStatusMatches(r, f.status),
    pending: deliverableOrder(r),
    inView: salesForAdmin.orderInRange(r, {
      view: f.view === 'all' ? undefined : f.view,
      start: f.start,
      end: f.end,
      retainPending: !!f.months && f.view === 'current',
    }),
  };
}
/** 采购单的状态：页面叫法（待到货、已到齐……）或采购单视图的状态值（已订货、全部到货……）换成状态值，都不是返回 undefined */
export const purchaseStatusValue = (status: string) =>
  purchaseDisplay.purchaseStatusOptions.find(([value, label]) => value === status || label === status)?.[0];
/**
 * 采购单：状态和采购单页面的筛选同一个比法（modules/operations/shared/purchase-filters.ts 的 matchesPurchase），
 * “待到货”只算已订货、还没到货的（records-read.ts 先核对过叫法）；待办是还没到齐的
 */
function purchaseSpecific(r: ModuleRows['purchases'][number], f: RecordFilters): Specific {
  const status = f.status ? purchaseStatusValue(f.status) : undefined;
  return {
    status: !!status && matchesPurchase(r, { status }),
    pending: pendingPurchase(r),
    inView: null,
  };
}
/**
 * 单据：界面叫法（和列表的状态筛选同一个比法）；人说的旧叫法（已确认收货、已冲销这类）按存的状态认
 * （modules/flow/shared/physical-flow.ts 的 matchesFlowSaying），界面上不再显示这些词
 */
function flowSpecific(r: Parameters<typeof flowForAdmin.matchesFlowStatus>[0] & Fields, kind: FlowKind, f: RecordFilters): Specific {
  const wanted = f.status;
  if (!wanted) return generic(r, f);
  return { ...generic(r, f), status: statusFields(r, wanted) || (flowForAdmin.matchesFlowSaying(r, kind, wanted) ?? flowForAdmin.matchesFlowStatus(r, kind, wanted)) };
}

/** 筛出来的记录，带着模块（汇总按模块用各自的类型） */
export type MatchedRows = { [M in Module]: { module: M; rows: ModuleRows[M] } }[Module];
/** 按筛选条件挑记录：读这个模块的全部记录，逐条按共用条件和模块自己的判断筛 */
export function matchingRows(store: Store, actor: Actor, archived: boolean, s: FilterScope): MatchedRows {
  const pick = <R extends Fields>(rows: R[], specific: (r: R) => Specific) => rows.filter((r) => rowMatches(r, s, specific(r)));
  const { module, f } = s;
  const plain = (r: Fields) => generic(r, f);
  switch (module) {
    case 'orders':
      return { module, rows: pick(recordRows(store, module, actor, archived), (r) => orderSpecific(r, f)) };
    case 'purchases':
      return { module, rows: pick(recordRows(store, module, actor, archived), (r) => purchaseSpecific(r, f)) };
    case 'arrivals':
      return { module, rows: pick(recordRows(store, module, actor, archived), (r) => flowSpecific(r, 'arrival', f)) };
    case 'production_tasks':
      return { module, rows: pick(recordRows(store, module, actor, archived), (r) => flowSpecific(r, 'task', f)) };
    case 'production_records':
      return { module, rows: pick(recordRows(store, module, actor, archived), (r) => flowSpecific(r, 'production', f)) };
    case 'deliveries':
      return { module, rows: pick(recordRows(store, module, actor, archived), (r) => flowSpecific(r, 'delivery', f)) };
    case 'customers':
      return { module, rows: pick(recordRows(store, module, actor, archived), plain) };
    case 'products':
      return { module, rows: pick(recordRows(store, module, actor, archived), plain) };
    case 'suppliers':
      return { module, rows: pick(recordRows(store, module, actor, archived), plain) };
    case 'raw_inventory':
      return { module, rows: pick(recordRows(store, module, actor, archived), plain) };
    case 'finished_inventory':
      return { module, rows: pick(recordRows(store, module, actor, archived), plain) };
    case 'movements':
      return { module, rows: pick(recordRows(store, module, actor, archived), plain) };
  }
}
