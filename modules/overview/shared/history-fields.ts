import { fieldRegistry, isRecord } from '../../core/shared/index.js';
import {
  recordStatusActionNames, salesFields, type Customer, type Order, type orderDisplayStatus, type Product,
} from '../../sales/shared/index.js';
import {
  movementLabels, operationsFieldReferences,
  type purchaseDisplay, type PurchaseView, type StockItemView, type SupplierView,
} from '../../operations/shared/index.js';
import { flowSharedForOverview, type flowStatusText, type FlowDocument } from '../../flow/shared/index.js';

/*
 * 修改历史的词表（record-history.ts 用）：字段引用哪张表、哪些是内部字段、数量和尺寸是哪几项、存代码的字段怎么叫、
 * 每种动作的叫法，以及字段中文名和审计里引用到的编号。
 */

/** 一层层展开对象和数组里的字段名 */
type FieldsOf<T> = T extends readonly (infer E)[]
  ? FieldsOf<E>
  : T extends object
    ? { [K in keyof T & string]: K | FieldsOf<T[K]> }[keyof T & string]
    : never;
/**
 * 修改历史认得的字段名，从审计里存的几类记录（客户、产品、订单、供应商、采购单、库存品、单据）和状态叫法要看的几项推出来。
 * 代码里写死的字段名都经 field 写：记录改了字段名而这里漏改时编译不过（modules/overview/tests/history-field-names.test.ts）。
 */
export type HistoryField = FieldsOf<
  | Customer | Product | Order | SupplierView | PurchaseView | StockItemView | FlowDocument
  | Parameters<typeof flowStatusText>[0] | Parameters<typeof orderDisplayStatus>[0]
  | Parameters<typeof purchaseDisplay.purchaseState>[0]
>;
/** 修改历史在审计记录里认得的字段（字段名由上面的记录类型核对） */
export type HistoryRow = { readonly [K in HistoryField]?: unknown };
export const field = (name: HistoryField) => name;

const references = { ...salesFields.references, ...operationsFieldReferences, ...flowSharedForOverview.references };
type Reference = (typeof references)[keyof typeof references];
type HistoryRefTable = Extract<Reference, { history: string }>['history'];
export type HistoryRefs = Partial<Record<HistoryRefTable, Record<string, { name: string; unit?: string }>>>;

/** 栏目 → 修改历史按哪类记录查名称，由该类记录的主人提供。 */
export const refTables: Partial<Record<string, HistoryRefTable>> = Object.fromEntries(
  Object.entries(references).flatMap(([key, ref]) => 'history' in ref ? [[key, ref.history]] : []),
);
/** 引用编号旁边单据里自己存的名称快照：编号查不到（删了）时先用它，再不行写“已删除的记录” */
export const snapshotNames: Record<string, HistoryField> = {
  customerId: 'customerName',
  siteId: 'siteName',
  supplierId: 'supplierName',
  productId: 'productName',
} satisfies Partial<Record<keyof typeof references, HistoryField>>;
/** 有中文名、但只是内部编号或系统字段的，不显示 */
export const internalFields: ReadonlySet<string> = new Set<HistoryField>([
  'id',
  'version',
  'createdAt',
  'updatedAt',
  'sourceId',
  'orderLineId',
  'purchaseLineId',
  'orderBatchId',
  'requestId',
  'movements',
  'dimensionUnitRaw',
]);
export const quantityFields: ReadonlySet<string> = new Set<HistoryField>([
  'quantity',
  'goodQuantity',
  'scrapQuantity',
  'issued',
  'returned',
  'statedQuantity',
  'acceptedQuantity',
  'rejectedQuantity',
  'stockedQuantity',
]);
export const sizeFields: ReadonlySet<string> = new Set<HistoryField>(['length', 'width', 'height', 'dimensionUnit']);
export const lineFields: ReadonlySet<string> = new Set<HistoryField>(['lines', 'materials', 'sites']);
/**
 * 修改历史里每种动作的叫法。服务端写审计的动作都要在这里（modules/overview/tests/record-history-audit.test.ts 逐个核对）；
 * 没登记的界面写“其他操作”，不露英文代码。
 */
export const historyActionNames: Record<string, string> = {
  create: '新建',
  update: '修改',
  archive: '归档',
  restore: '恢复',
  delete: '删除',
  confirm: '确认',
  cancel: '取消',
  // 订单、采购单的状态动作（modules/operations/shared/record-status.ts）：确认、取消和上面同名，另有退回、恢复为待确认/待订货
  revert: recordStatusActionNames.revert,
  reinstate: recordStatusActionNames.reinstate,
  reverse: '撤销',
  // 单据流转记的动作（modules/flow/server/rules/service.ts）。界面不说“草稿”：还没核对的单据新建、修改就叫新建、修改
  'create-draft': '新建',
  'update-draft': '修改',
  'update-confirmed-task': '修改已下达的任务',
  'issue-task': '安排生产（下达）',
  schedule: '调整计划日期',
  delivered: '确认送达',
  // 已生效的到货、送货、完工单只改说明：备注、时间、地址联系人、操作人（modules/flow/server/correction/document-info.ts）
  'edit-info': '编辑说明',
  // 更正已生效的到货、送货、完工单（modules/flow/server/correction/correction.ts）：原单、替代单各记一条，到货的采购单上也记一条
  correct: '更正',
  // 本机管理员改库存品时到货单里的纸板资料跟着改（modules/flow/server/rules/maintenance-cascade.ts）
  'edit-related-stock': '库存品资料同步到单据',
  // 本机管理员改订单时送货单跟着变（modules/flow/server/rules/order-edit-cascade.ts 记的三种）
  'split-delivery': '拆分送货单',
  'remove-delivery-lines': '送货单去掉明细',
  'change-delivery-customer': '送货单换客户',
  // 改客户名称、厂区资料时待送货单跟着换（modules/flow/server/rules/site-edits.ts；代码沿用最初只同步厂区时起的名字）
  'sync-delivery-site': '客户资料同步到送货单',
  // 库存品上记的出入库（modules/operations/server/service.ts 的 recordMovement），叫法和库存流水一样
  in: movementLabels.in,
  out: movementLabels.out,
  adjust: movementLabels.adjust,
  purchase: movementLabels.purchase,
  // 导出采购单、送货单（modules/documents/server/service.ts）
  generate: '导出单据',
  'download-complete': '导出完成',
  // 订货单上记的：采购单改了、或删除时从订货单里移出（modules/operations/server/batches/batches.ts、deletion.ts）
  detach: '移出采购单',
};
export const historyActionName = (action: string) => historyActionNames[action] || '其他操作';

/** 审计内容往下找引用编号最多找几层（内容是服务端自己写的，几层就到底；防止异常数据绕圈） */
const MAX_REF_DEPTH = 8;

/** 审计内容里引用到的编号，按表收齐，给服务端一次查名称（不逐条查） */
export function historyRefIds(details: unknown[], self?: { module: string; id: number }) {
  const found = new Map<HistoryRefTable, Set<number>>();
  const add = (table: HistoryRefTable, v: unknown) => {
    if (typeof v !== 'number' || !Number.isSafeInteger(v) || v <= 0) return;
    const ids = found.get(table) ?? new Set<number>();
    ids.add(v);
    found.set(table, ids);
  };
  const walk = (v: unknown, depth: number) => {
    if (depth > MAX_REF_DEPTH) return;
    if (Array.isArray(v)) for (const x of v) walk(x, depth + 1);
    else if (isRecord(v))
      for (const [k, x] of Object.entries(v)) {
        const table = refTables[k];
        if (table) Array.isArray(x) ? x.forEach((n) => add(table, n)) : add(table, x);
        else walk(x, depth + 1);
      }
  };
  for (const d of details) walk(d, 0);
  const stock = operationsFieldReferences.stockId.history;
  if (self?.module === stock) add(stock, self.id);
  return found;
}

/**
 * 字段中文名：栏目登记表的叫法，不带单位（这里显示的是名称、按元写好的金额）。
 * 内部字段、没有中文名的返回 null（不显示）。
 */
export function historyFieldLabel(key: string, parent = '', module = '') {
  if (internalFields.has(key)) return null;
  return fieldRegistry.name(key, { record: module, parent }) ?? null;
}
