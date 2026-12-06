// 记录适配的表：客户产品订单、采购库存、单据流转经各自插座交来的记录适配（形状见 sockets/record-adapters.ts），按全站记录种类
// （数据管理页）和记录模块（助手 records.*）放好。数据管理的读、筛、存、汇总都按这张表跑，不认识各模块的记录。
// 各家适配要别家的东西（金额合计、流水来源单据上的往来单位、单据补名称用的供应商名这些）由这里从别家插座接过去。
// 档案、订单、采购单、库存品没给读法、归档的，接上删除归档按类型读、归档恢复的那一份；助手按记录模块读档案、订单、采购单时
// 用同一份读法，再补上归档标记。
import type { Actor, Store } from '../../core/server/index.js';
import { lifecycleForAdmin } from '../../lifecycle/server/index.js';
import { salesForAdmin } from '../../sales/server/index.js';
import { operationsForAdmin } from '../../operations/server/index.js';
import { flowForAdmin } from '../../flow/server/index.js';
import type { DataManagementApi } from '../shared/index.js';
import type { RecordKind, RecordModule } from '../shared/record-modules.js';
import type { Fields, ManagedAdapter, RecordAdapter } from './sockets/record-adapters.js';
import type { RecordFilters } from './assistant/records-filter.js';

const sales = salesForAdmin.recordAdapters({ sumMoney: operationsForAdmin.sumMoney });
const operations = operationsForAdmin.recordAdapters({ documentParties: flowForAdmin.documentParties });
const flow = flowForAdmin.recordAdapters({
  supplierNames: operationsForAdmin.supplierNames,
  batchNumbers: operationsForAdmin.batchNumbers,
  purchaseLines: operationsForAdmin.purchaseLines,
});

type ManagedList = DataManagementApi['GET /management/records']['response'];
/** 数据管理列表上的一条（显示用的 record）和编辑窗的内容（input），和接口表同一个形状 */
export type ManagedRecord = ManagedList['records'][number]['record'];
export type ManagedInput = ManagedList['records'][number]['input'];
/** 数据管理的模块：全站记录种类（流水不是能单独管的记录） */
export type ManagedModule = Exclude<RecordKind, 'movements'>;
/** 删除归档管的档案、订单、采购单、库存品 */
type Entity = Parameters<typeof lifecycleForAdmin.changeLifecycle>[1];

/** 档案、订单、采购单、库存品：没给读法、归档的接上删除归档那一份 */
function entity<K extends Entity, A extends object>(kind: K, adapter: A) {
  return {
    read: (store: Store, includeArchived: boolean, ids?: readonly number[]) => lifecycleForAdmin.businessRecords(store, kind, ids, includeArchived),
    archive: (store: Store, raw: unknown, actor: Actor) => lifecycleForAdmin.changeLifecycle(store, kind, raw, actor),
    ...adapter,
  };
}

const managed = {
  customers: entity('customers', sales.managed.customers),
  products: entity('products', sales.managed.products),
  orders: entity('orders', sales.managed.orders),
  suppliers: entity('suppliers', operations.managed.suppliers),
  purchases: entity('purchases', operations.managed.purchases),
  stock_items: entity('stock_items', operations.managed.stock_items),
  ...flow.managed,
};
/** 数据管理页按全站记录种类用的适配 */
export const managedAdapters: { readonly [M in ManagedModule]: ManagedAdapter<ManagedRecord, ManagedInput> } = managed;

type Typed = typeof managed;
/** 一种记录读出来的一条（适配的 input 收的那种） */
type RowOf<M extends ManagedModule> = Parameters<Typed[M]['input']>[0];
/** 列表上的一条：适配的 shown 另补了几项的；没有 shown 的同读出来的 */
type ShownOf<M extends ManagedModule> = Typed[M] extends { shown?: infer S }
  ? NonNullable<S> extends (...args: never[]) => (infer L)[] ? L : RowOf<M>
  : RowOf<M>;
/**
 * 按种类写死的调用（测试、只管一种记录的地方）拿到的类型：选中的一条、列表上的一条（各模块另补的几项按字段名读）、编辑窗的内容。
 * 只是类型，数据管理按适配跑的都是 ManagedRecord、ManagedInput
 */
export type RecordOf<M extends ManagedModule> = RowOf<M> & ManagedRecord;
export type ListedOf<M extends ManagedModule> = ShownOf<M> & ManagedRecord;
export type InputOf<M extends ManagedModule> = ReturnType<Typed[M]['input']>;
export const isManagedModule = (module: string): module is ManagedModule => Object.hasOwn(managedAdapters, module);

/** 档案、订单、采购单：按记录种类读（和数据管理页同一份），补上归档标记（一次批量取） */
function business<K extends ManagedModule, A extends object>(kind: K, adapter: A) {
  return {
    rows: (store: Store, archived: boolean, only?: readonly number[]) => {
      const archivedIds = store.archivedIds(kind);
      return managedAdapters[kind].read(store, archived, only).map((r) => ({ ...r, archived: archivedIds.has(r.id) }));
    },
    ...adapter,
  };
}

/** 助手 records.* 按记录模块用的适配 */
export const recordAdapters: { readonly [M in RecordModule]: RecordAdapter<Fields, RecordFilters> } = {
  customers: business('customers', sales.records.customers),
  products: business('products', sales.records.products),
  orders: business('orders', sales.records.orders),
  suppliers: business('suppliers', operations.records.suppliers),
  purchases: business('purchases', operations.records.purchases),
  raw_inventory: operations.records.raw_inventory,
  finished_inventory: operations.records.finished_inventory,
  arrivals: flow.records.arrivals,
  production_tasks: flow.records.production_tasks,
  production_records: flow.records.production_records,
  deliveries: flow.records.deliveries,
  movements: operations.records.movements,
};

/** 筛选键的取值（客户产品订单、采购库存定的） */
export const filterValues = { ...sales.filters, ...operations.filters };
/** records.summarize 的 allocation：按订单算用料张数 */
export const allocation = sales.allocation;
/** 订单的记录模块（从收件新建订单用它的保存，存好的是带进度的订单） */
export const orderRecords = sales.records.orders;
