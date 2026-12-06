// 只管：按记录模块读记录（助手的 records.* 用）——取列表 recordRows、按编号取一条 recordRow、记录在页面上的链接 recordLink，
// 页面报的记录种类换成记录模块 moduleOfPage。
// 模块名单、中文名和全站记录种类的对照在 modules/admin/server/assistant/record-modules.ts；档案、库存品和单据走数据管理的记录读口
// （ManagedRecords），单据补好关联的名称，这里再补筛选用的归档标记、关联客户。别的模块的读法经它们交给数据管理的插座取。
import { z } from 'zod';
import type { Actor, Store } from '../../../core/server/index.js';
import { requireSignedIn } from '../../../core/server/index.js';
import { pageHref } from '../../../core/shared/index.js';
import { flowDocHref, recordKinds, type FlowDocView, type FlowKind } from '../../../flow/shared/index.js';
import { flowEntityPrefix, type StockItemView } from '../../../operations/shared/index.js';
import { salesForAdmin } from '../../../sales/server/index.js';
import { operationsForAdmin } from '../../../operations/server/index.js';
import { flowForAdmin } from '../../../flow/server/index.js';
import { recordModules, type RecordModule } from '../../shared/record-modules.js';
import { moduleOfRecord, stockKindOf } from './record-modules.js';
import { DataManagementService } from '../data-management-service.js';

export type Module = RecordModule;
export const moduleSchema = z.enum(recordModules);

/** 档案、订单、采购单这几个模块（直接是删除归档按类型读的记录） */
type BusinessModule = 'customers' | 'products' | 'orders' | 'suppliers' | 'purchases';
const businessModules: readonly Module[] = ['customers', 'products', 'orders', 'suppliers', 'purchases'];
const isBusinessModule = (m: Module): m is BusinessModule => businessModules.includes(m);
type InventoryModule = 'raw_inventory' | 'finished_inventory';
/** 去重的正整数编号 */
const ids = (list: unknown[]) => [...new Set(list.map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))];

/** 档案、订单、采购单：按模块读记录的那一份，补上归档标记（一次批量取） */
function businessRows<E extends BusinessModule>(store: Store, entity: E, archived: boolean, only?: readonly number[]) {
  const archivedIds = store.archivedIds(entity);
  return new DataManagementService(store).records.entities(entity, archived, only)
    .map((r) => ({ ...r, archived: archivedIds.has(r.id) }));
}
/** 原材料、成品库存：库存品按种类分开 */
function inventoryRows(store: Store, module: InventoryModule, archived: boolean, only?: readonly number[]): StockItemView[] {
  return operationsForAdmin.stock(store).items(archived, only).filter((i) => i.kind === stockKindOf(module));
}
/** 流水：补上产品、客户、供应商编号（筛选用）；库存品、订单、采购明细、来源单据只读流水用到的那几条 */
function movementRows(store: Store, movements = operationsForAdmin.stock(store).movements()) {
  const items = new Map(operationsForAdmin.stock(store).items(true, ids(movements.map((r) => r.item_id))).map((i) => [i.id, i]));
  const orders = new Map(salesForAdmin.records(store).ordersByIds(ids(movements.map((r) => r.customer_order_id)), true).map((o) => [o.id, o]));
  const lineSuppliers = operationsForAdmin.suppliersOfPurchaseLines(store, ids(movements.map((r) => r.purchase_line_id)));
  const fromFlowDocument = (r: (typeof movements)[number]) => String(r.source_kind).startsWith(flowEntityPrefix); // 流水的单据来源是 flow_<种类>
  const documentIds = ids(movements.filter(fromFlowDocument).map((r) => r.source_id));
  const documents = new Map(
    flowForAdmin
      .documents(store)
      .list(undefined, true, undefined, documentIds)
      .map((d) => [d.id, { customerId: d.kind === 'delivery' ? d.customerId : undefined, supplierId: d.kind === 'arrival' ? d.supplierId : undefined }]),
  );
  return movements.map((r) => {
    const fromFlow = fromFlowDocument(r) ? documents.get(Number(r.source_id)) : undefined;
    return {
      ...r,
      productId: items.get(Number(r.item_id))?.productId,
      customerId: orders.get(Number(r.customer_order_id))?.customerId || fromFlow?.customerId,
      supplierId: lineSuppliers.get(Number(r.purchase_line_id)) || fromFlow?.supplierId,
    };
  });
}
/** 一笔流水：按它的库存品和日期圈出那几笔（采购库存的 movementScope），不读全部流水 */
function movementRow(store: Store, id: string) {
  const scope = operationsForAdmin.movementScope(store, id);
  return scope ? movementRows(store, operationsForAdmin.stock(store).movements(scope)).find((r) => r.id === id) : undefined;
}
/** 到货记录给助手看的样子（rows 和 row 共用）。 */
function arrivalRows(records: ReturnType<ReturnType<typeof flowForAdmin.documents>['arrivalRecords']>) {
  return records.map((r) => ({
    ...r.document,
    ...r,
    receiptRecordId: r.id,
    id: r.flowId,
    kind: 'arrival' as const,
    archived: false,
    lines: r.lines.map((l) => ({ ...l, purchaseLineId: l.lineId })),
  }));
}
/** 单据挂的订单（生产任务自己的；完工单看它的生产任务的） */
function orderIdsOf(d: FlowDocView, tasks: Map<number, readonly number[]>): readonly number[] {
  if (d.kind === 'task') return d.orderIds;
  return d.kind === 'production' ? (tasks.get(Number(d.taskId)) ?? []) : [];
}
/** 完工单的生产任务、送货单的客户（别的单据没有） */
const taskOf = (d: FlowDocView) => (d.kind === 'production' ? d.taskId : undefined);
const customerOf = (d: FlowDocView) => (d.kind === 'delivery' ? d.customerId : undefined);
/**
 * 生产任务、完工、送货、到货单：按模块读记录的那一份（补好了产品、客户、供应商名），再补上关联的客户编号
 * （送货单的客户、挂的订单的客户，按客户筛选用）。按单据里出现的编号批量读，不全量加载后再找。
 */
function flowRows<K extends FlowKind>(store: Store, kind: K, archived: boolean, only?: readonly number[]) {
  const docs = new DataManagementService(store).records.documents(kind, archived, only);
  const taskIds = ids(docs.map(taskOf));
  const tasks = new Map(flowForAdmin.documents(store).list('task', true, undefined, taskIds).map((t) => [t.id, t.orderIds]));
  const orders = new Map(salesForAdmin.records(store).ordersByIds(ids(docs.flatMap((d) => [...orderIdsOf(d, tasks)])), true).map((o) => [o.id, o.customerId]));
  return docs.map((d) => ({
    ...d,
    customerIds: [...new Set([customerOf(d), ...orderIdsOf(d, tasks).map((id) => orders.get(id))].filter(Boolean))],
  }));
}

/** 各模块的记录列表长什么样 */
export type ModuleRows = {
  [M in BusinessModule]: ReturnType<typeof businessRows<M>>;
} & {
  raw_inventory: ReturnType<typeof inventoryRows>;
  finished_inventory: ReturnType<typeof inventoryRows>;
  arrivals: ReturnType<typeof arrivalRows>;
  production_tasks: ReturnType<typeof flowRows<'task'>>;
  production_records: ReturnType<typeof flowRows<'production'>>;
  deliveries: ReturnType<typeof flowRows<'delivery'>>;
  movements: ReturnType<typeof movementRows>;
};
/** 按编号取一条：和列表里那条一样；已归档的到货单不在到货记录里，按单据读，是单据的样子 */
export type ModuleRecords = { [M in Exclude<Module, 'arrivals'>]: ModuleRows[M][number] } & {
  arrivals: ModuleRows['arrivals'][number] | ReturnType<typeof flowRows<'arrival'>>[number];
};
export type ModuleRecord = ModuleRecords[Module];
/** 记录的版本号（流水没有版本） */
export const recordVersion = (r: ModuleRecord) => ('version' in r ? r.version : undefined);

export function recordRows<M extends Module>(store: Store, module: M, actor: Actor, archived?: boolean): ModuleRows[M];
export function recordRows(store: Store, module: Module, actor: Actor, archived = false): ModuleRows[Module] {
  requireSignedIn(actor);
  if (isBusinessModule(module)) return businessRowsOf(store, module, archived);
  switch (module) {
    case 'raw_inventory':
    case 'finished_inventory':
      return inventoryRows(store, module, archived);
    case 'arrivals':
      return arrivalRows(flowForAdmin.documents(store).arrivalRecords());
    case 'production_tasks':
      return flowRows(store, 'task', archived);
    case 'production_records':
      return flowRows(store, 'production', archived);
    case 'deliveries':
      return flowRows(store, 'delivery', archived);
    case 'movements':
      return movementRows(store);
  }
}
/** 档案、订单、采购单按模块分开取（每个模块各自的记录类型） */
function businessRowsOf(store: Store, module: BusinessModule, archived: boolean, only?: readonly number[]): ModuleRows[BusinessModule] {
  switch (module) {
    case 'customers':
      return businessRows(store, module, archived, only);
    case 'products':
      return businessRows(store, module, archived, only);
    case 'orders':
      return businessRows(store, module, archived, only);
    case 'suppliers':
      return businessRows(store, module, archived, only);
    case 'purchases':
      return businessRows(store, module, archived, only);
  }
}
/** 单据的编号是正整数；流水是 UUID */
function numericId(id: number | string) {
  const n = Number(id);
  return Number.isSafeInteger(n) && n > 0 && String(n) === String(id) ? n : null;
}
/**
 * 按主键取一条，结构和 rows() 里那条完全一样。档案、库存品、单据都按编号直接查，流水按它的库存品和日期圈出来，
 * 都不全量加载后再 find。
 */
export function recordRow<M extends Module>(store: Store, module: M, actor: Actor, archived: boolean, id: number | string): ModuleRecords[M] | undefined;
export function recordRow(store: Store, module: Module, actor: Actor, archived: boolean, id: number | string): ModuleRecord | undefined {
  return recordRowsByIds(store, module, actor, archived, [id])[0];
}
/**
 * 按主键取几条，和给的编号一一对应（没有的是 undefined），每条和 rows() 里那条完全一样。档案、库存品、单据按编号一次批量读；
 * 流水的编号是 UUID，按它的库存品和日期逐条圈出来。
 */
export function recordRowsByIds<M extends Module>(store: Store, module: M, actor: Actor, archived: boolean, wanted: readonly (number | string)[]): (ModuleRecords[M] | undefined)[];
export function recordRowsByIds(store: Store, module: Module, actor: Actor, archived: boolean, wanted: readonly (number | string)[]): (ModuleRecord | undefined)[] {
  requireSignedIn(actor);
  if (module === 'movements') return wanted.map((id) => movementRow(store, String(id)));
  const numbers = [...new Set(wanted.map(numericId).filter((n) => n !== null))];
  const found = new Map<number, ModuleRecord>();
  for (const row of numbers.length ? numberedRows(store, module, archived, numbers) : []) if (!found.has(Number(row.id))) found.set(Number(row.id), row);
  return wanted.map((id) => {
    const n = numericId(id);
    return n === null ? undefined : found.get(n);
  });
}
/** 按编号批量读（编号都是正整数），顺序不管、调用方按编号对上 */
function numberedRows(store: Store, module: Exclude<Module, 'movements'>, archived: boolean, only: readonly number[]): readonly ModuleRecord[] {
  // 到货：按到货单编号。到货记录里没有已归档的到货单，要读已归档的（比如恢复）按单据读
  if (module === 'arrivals') {
    const rows = arrivalRows(flowForAdmin.documents(store).arrivalRecords({}, { flowIds: only })),
      listed = new Set(rows.map((r) => r.id)),
      missing = only.filter((n) => !listed.has(n));
    return archived && missing.length ? [...rows, ...flowRows(store, 'arrival', true, missing)] : rows;
  }
  if (isBusinessModule(module)) return businessRowsOf(store, module, archived, only);
  switch (module) {
    case 'raw_inventory':
    case 'finished_inventory':
      return inventoryRows(store, module, archived, only);
    case 'production_tasks':
      return flowRows(store, 'task', archived, only);
    case 'production_records':
      return flowRows(store, 'production', archived, only);
    case 'deliveries':
      return flowRows(store, 'delivery', archived, only);
  }
}
/**
 * 页面报的全站记录种类和编号换成记录模块（页面上正在看的那条记录）：库存品按这一条是原材料还是成品分；
 * 不认识的种类、已经不在的库存品没有
 */
export function moduleOfPage(store: Store, record: string, id: number): Module | undefined {
  const kind = recordKinds.find((k) => k === record);
  if (kind !== 'stock_items') return kind && moduleOfRecord(kind);
  const item = operationsForAdmin.stock(store).items(true, [id])[0];
  return item && moduleOfRecord(kind, item.kind);
}
/** 记录在页面上的链接要用的几项 */
type Linkable = { id: number | string; archived?: boolean; name?: string; number?: string };
/**
 * 记录在页面上的链接：和页面别处一样直接打开那一条（到货行的编号就是到货单编号），已归档的也一样
 * （单条读取和已归档列表同一条线，modules/core/server/http/permissions.ts 的 includeArchivedForRecord）。供应商页不从地址打开，按名称搜
 */
export function recordLink(module: Module, row: Linkable) {
  switch (module) {
    case 'arrivals':
      return flowDocHref('arrival', Number(row.id), row.archived);
    case 'deliveries':
      return flowDocHref('delivery', Number(row.id), row.archived);
    case 'production_tasks':
      return flowDocHref('task', Number(row.id), row.archived);
    case 'production_records':
      return flowDocHref('production', Number(row.id), row.archived);
    case 'movements':
      return pageHref('warehouse', { flow: true });
    case 'raw_inventory':
      return pageHref('warehouse', { kind: 'raw', record: Number(row.id), archived: row.archived });
    case 'finished_inventory':
      return pageHref('warehouse', { kind: 'finished', record: Number(row.id), archived: row.archived });
    case 'orders':
      return pageHref('orders', { order: Number(row.id), archived: row.archived });
    case 'customers':
    case 'products':
    case 'purchases':
      return pageHref(module, { record: Number(row.id), archived: row.archived });
    case 'suppliers':
      return pageHref('suppliers', { q: String(row.name), archived: row.archived });
  }
}
