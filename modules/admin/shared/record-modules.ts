import { flowKinds, type FlowKind, type recordKinds } from '../../flow/shared/index.js';
import { operationsDeletion, operationsFieldReferences, stockKind } from '../../operations/shared/index.js';
import { salesFields } from '../../sales/shared/index.js';
import { pageHref } from '../../core/shared/index.js';

/*
 * 记录模块（助手查记录、改记录的 records.* 的 module，raw_inventory 这一套）和全站记录种类的对照：只在这里写一次。
 * 全站记录种类是修改历史、删除、数据管理、页面“正在看哪条记录”用的那一套（档案表名、stock_items、单据种类），
 * 页面只报全站记录种类，记录模块由服务器按这张表翻译（库存品按它是原材料还是成品分两个模块）。
 * 数据管理服务端直接用；助手经插座 adminForAssistant 的 recordModules 取（打开页面的别名 modulePages 是其中的 pages）。
 */

/** 记录模块；顺序就是给模型看的顺序 */
export const recordModules = [
  'customers',
  'products',
  'orders',
  'suppliers',
  'purchases',
  'raw_inventory',
  'finished_inventory',
  'arrivals',
  'production_tasks',
  'production_records',
  'deliveries',
  'movements',
] as const;
export type RecordModule = (typeof recordModules)[number];
/** 全站记录种类（流水不是能单独管的记录，记录模块单列一个 movements） */
export type RecordKind = (typeof recordKinds)[number] | 'movements';
/** 库存品是原材料还是成品 */
export type StockKind = (typeof stockKind.values)[number];

/** 每个记录模块：中文名、全站记录种类、库存品是哪一种、有专门页面的打开哪一页（助手 ui.open 的别名） */
type ModuleEntry = { name: string; record: RecordKind; stockKind?: StockKind; page?: string };
const moduleTable: Record<RecordModule, ModuleEntry> = {
  [salesFields.references.customerId.table]: { name: '客户', record: salesFields.references.customerId.table },
  [salesFields.references.productId.table]: { name: '产品', record: salesFields.references.productId.table },
  [salesFields.references.orderId.table]: { name: '订单', record: salesFields.references.orderId.table },
  [operationsFieldReferences.supplierId.table]: { name: '供应商', record: operationsFieldReferences.supplierId.table },
  [operationsDeletion.purchaseTable]: { name: '采购单', record: operationsDeletion.purchaseTable },
  raw_inventory: { name: '原材料库存', record: operationsFieldReferences.stockId.table, stockKind: stockKind.raw, page: pageHref('warehouse', { kind: stockKind.raw }) },
  finished_inventory: { name: '成品库存', record: operationsFieldReferences.stockId.table, stockKind: stockKind.finished, page: pageHref('warehouse', { kind: stockKind.finished }) },
  arrivals: { name: '到货', record: 'arrival', page: pageHref('warehouse', { arrivals: true }) },
  production_tasks: { name: '生产任务', record: 'task', page: pageHref('production') },
  production_records: { name: '完工记录', record: 'production', page: pageHref('production', { view: 'production' }) },
  deliveries: { name: '送货', record: 'delivery', page: pageHref('warehouse', { kind: 'finished', deliveries: true }) },
  movements: { name: '流水', record: 'movements', page: pageHref('warehouse', { flow: true }) },
};

export const isRecordModule = (v: unknown): v is RecordModule => recordModules.some((m) => m === v);
/** 模块的中文名 */
export const moduleName = (module: RecordModule) => moduleTable[module].name;
/** 模块对应的全站记录种类 */
export const recordKindOf = (module: RecordModule) => moduleTable[module].record;
/** 库存品模块是原材料还是成品；别的模块没有 */
export const stockKindOf = (module: RecordModule) => moduleTable[module].stockKind;
/** 单据模块的单据种类；别的模块没有 */
export const flowKindOfModule = (module: RecordModule): FlowKind | undefined => flowKinds.find((k) => k === recordKindOf(module));
/** 全站记录种类（库存品再加种类）对应的记录模块；对不上是 undefined */
export const moduleOfRecord = (record: RecordKind, stockKind?: StockKind) =>
  recordModules.find((m) => moduleTable[m].record === record && moduleTable[m].stockKind === stockKind);
/** 有专门页面的模块：模块名 → 页面地址（助手的 ui.open 按模块名打开） */
export const modulePages: Record<string, string> = Object.fromEntries(
  recordModules.flatMap((m) => {
    const page = moduleTable[m].page;
    return page ? [[m, page]] : [];
  }),
);
