// 只管：records.search、records.summarize 的筛选——能用的筛选键（给模型看的参数结构和执行时的校验同一份），
// 和按筛选条件挑记录：各模块共用的条件读记录上的字段，订单、采购单、单据各自的状态、待办、日期范围由各自的记录适配判断。
// 筛选键的取值（订单的发货进度和范围、采购单的业务状态和到货进度、库存品种类、流水方向）由各业务模块的记录适配给。
import { z } from 'zod';
import { type Actor } from '../../../core/server/index.js';
import { ISO_DATE_LENGTH, dateSchema } from '../../../core/shared/index.js';
import type { Store } from '../../../core/server/index.js';
import { recordModules } from '../../shared/record-modules.js';
import { filterValues, recordAdapters } from '../record-adapters.js';
import type { Specific } from '../sockets/record-adapters.js';
import { fieldList, isFields, type Fields } from './context.js';
import { recordRows, type Module } from './record-rows.js';
import { toolKit } from '../../../core/server/index.js';
const { MONTHS_MAX, positive } = toolKit;

/** 状态叫法最多几个字（按单号、名称、规格找的字和列表筛选同一个上限 SEARCH_MAX_LENGTH） */
const STATUS_MAX_CHARS = 40;
/** 查哪些记录：没归档的、已归档的、全部（records.get 也用） */
export const recordLifecycles = ['active', 'archived', 'all'] as const;

/** 能按状态筛的模块的状态叫法（订单可选：……；采购单可选：……），参数说明里列给模型 */
const statusOptions: string = recordModules
  .flatMap((m) => {
    const statuses = recordAdapters[m].statuses;
    return statuses ? [recordAdapters[m].name + '可选：' + statuses.join('、')] : [];
  })
  .join('；');
/**
 * 查记录、汇总能用的筛选键：给模型看的参数结构和执行时的校验用同一份，写错键时报错里列出能用的，不接受别名。
 * 按单号、名称、规格找都用 q。
 */
const filterShape = {
  q: z.string().max(filterValues.searchMax).optional(),
  customerId: positive.optional(),
  unassigned: z.boolean().optional().describe('产品专用：只看还没定所属客户的产品'),
  supplierId: positive.optional(),
  productId: positive.optional(),
  stockId: positive.optional(),
  status: z
    .string()
    .max(STATUS_MAX_CHARS)
    .optional()
    .describe('状态，用页面上的叫法。' + statusOptions),
  businessStatus: z.enum(filterValues.businessStatuses).optional(),
  arrivalProgress: z.enum(filterValues.arrivalProgresses).optional(),
  shippingProgress: z.enum(filterValues.shippingProgresses).optional(),
  pending: z.boolean().optional(),
  start: dateSchema.optional(),
  end: dateSchema.optional(),
  months: z.number().int().min(1).max(MONTHS_MAX).optional(),
  archived: z.boolean().optional(),
  lifecycle: z.enum(recordLifecycles).optional(),
  view: z.enum([...filterValues.orderViews, 'all']).optional(),
  kind: z.enum(filterValues.stockKinds).optional(),
  direction: z.enum(filterValues.movementDirections).optional(),
};
export const FILTER_KEYS_HINT = '能用的筛选键：' + Object.keys(filterShape).join('、') + '；按单号、名称、规格找用 q，日期用 start、end。';
export const filterSchema = z.strictObject(filterShape, {
  error: (issue) =>
    issue.code === 'unrecognized_keys' ? '筛选条件里没有“' + issue.keys.join('、') + '”。' + FILTER_KEYS_HINT : undefined,
});
export type RecordFilters = z.output<typeof filterSchema>;

/** 各模块共用的条件按字段名读记录（Fields：模块不同，字段不同） */
const text = (v: unknown) => (typeof v === 'string' ? v : '');

/** 通用的状态比法：记录上的状态、发货进度、到货进度、采购业务状态有一个是这个字就算 */
const statusFields = (r: Fields, status: string) =>
  r.status === status || r.shippingProgress === status || r.arrivalProgress === status || r.businessStatus === status;
const generic = (r: Fields, f: RecordFilters): Specific => ({ status: !!f.status && statusFields(r, f.status), pending: null, inView: null });
/** 筛选的现场：模块、筛选条件、按所属产品或采购单关联出来的库存品编号（没有是 null） */
export type FilterScope = { module: Module; f: RecordFilters; partyIds: Set<number> | null };

/** 库存品模块（原材料、成品） */
const isInventory = (module: Module) => !!recordAdapters[module].stockKind;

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
/** 客户、供应商：库存品按所属产品或采购单关联出来，别的看记录上的编号 */
function partyMatch(r: Fields, s: FilterScope) {
  const { f, partyIds } = s;
  if (partyIds) return partyIds.has(Number(r.id));
  const customerIds = Array.isArray(r.customerIds) ? r.customerIds : [];
  return (
    (!f.customerId || r.customerId === f.customerId || customerIds.includes(f.customerId)) &&
    (!f.supplierId || r.supplierId === f.supplierId)
  );
}
/** 库存品：库存品模块看自己，流水看它的库存品（item_id），单据看成品库存和明细、领料用的库存品 */
function stockMatch(r: Fields, s: FilterScope) {
  const { f, module } = s;
  if (!f.stockId) return true;
  if (isInventory(module)) return r.id === f.stockId;
  return (
    Number(r.item_id) === f.stockId ||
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
/** 共用条件和模块另加的条件（产品只看没定客户的）都合 */
function rowMatches(r: Fields, s: FilterScope, specific: Specific) {
  const extra = recordAdapters[s.module].extra;
  return (
    (!extra || extra(r, s.f)) &&
    fieldMatch(r, s.f) &&
    textMatch(r, (s.f.q || '').toLowerCase()) &&
    partyMatch(r, s) &&
    stockMatch(r, s) &&
    statusMatch(s.f, specific) &&
    pendingMatch(r, s.f, specific) &&
    dateMatch(r, s, specific)
  );
}

/** 按筛选条件挑记录：读这个模块的全部记录，逐条按共用条件和模块自己的判断（记录适配的 specific，没有用通用的）筛 */
export function matchingRows(store: Store, actor: Actor, archived: boolean, s: FilterScope): readonly Fields[] {
  const { specific } = recordAdapters[s.module];
  return recordRows(store, s.module, actor, archived).filter((r) => {
    const base = generic(r, s.f);
    return rowMatches(r, s, specific ? specific(r, s.f, base) : base);
  });
}
