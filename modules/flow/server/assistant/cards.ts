// 只管：确认卡片上单据怎么写（插座 flowForAssistant 的 cards）：到货、生产任务、完工、送货四种单据和采购退货——
// 读一条（带上客户、供应商的名称）、标题、每行品名数量、新建时的标题（带每行摘要）、作为目标时列原单每行或更正前后、
// 版本号、人能改的字段。助手的卡片内核按 kind 找到它们来写卡片。
import type { Store, toolKit } from '../../../core/server/index.js';
import { fieldRegistry, isRecord } from '../../../core/shared/index.js';
import { operationsForFlow } from '../../../operations/server/index.js';
import { salesForFlow } from '../../../sales/server/index.js';
import { arrivalSchema, deliverySchema, flowDocNames, flowEntity, productionSchema, taskSchema, type FlowKind } from '../../shared/index.js';
import { PurchaseReturns } from '../arrival/returns.js';
import { documentVersions, pendingCompletionVersions } from '../documents/document-lookups.js';
import { FlowService } from '../rules/service.js';
import { correctionCardLines } from './corrections.js';
import type { ToolContext } from './context.js';

type Row = Record<string, unknown>;
type Line = toolKit.CardLine;
type CardKind = toolKit.RecordCardKind<ToolContext>;

/** 不定形的值按名字取字段、当数组用：不是对象、不是数组都当没有 */
const at = (value: unknown, key: string): unknown => (isRecord(value) ? value[key] : undefined);
const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const inParens = (v: unknown) => (v ? '（' + v + '）' : '');
const partyOf = (row: Row) => row.customerName || row.supplierName || '';

/** 单据上带上客户、供应商的名称，卡片第一行写“送货单 SH-…（客户乙）” */
function documentRow(store: Store, id: number): Row {
  const doc = new FlowService(store).get(id);
  return {
    ...doc,
    customerName: doc.kind === 'delivery' ? doc.customerName || salesForFlow.records(store).customers(true, [doc.customerId])[0]?.name : undefined,
    supplierName: doc.kind === 'arrival' ? doc.supplierName || operationsForFlow.supplierName(store, doc.supplierId) : undefined,
  };
}

/** 按编号读库存品的名称、单位（含归档的）；不是编号是 undefined */
function stockReader(store: Store) {
  return (id: unknown) => (typeof id === 'number' ? operationsForFlow.stockItem(store, id) : undefined);
}
type StockOf = ReturnType<typeof stockReader>;
/** 一行明细的品名：产品名、实物名、行上的名称，都没有就按库存品 */
const lineName = (stockOf: StockOf, l: unknown) =>
  at(l, 'productName') || at(at(l, 'item'), 'name') || at(l, 'name') || stockOf(at(l, 'stockId'))?.name || '';
/** 一行明细的单位：行上的、实物的、库存品的，都没有用单据的 */
const lineUnit = (stockOf: StockOf, l: unknown, docUnit: unknown) =>
  at(l, 'unit') || at(at(l, 'item'), 'unit') || stockOf(at(l, 'stockId'))?.unit || docUnit || '';
const lineQuantity = (l: unknown) => at(l, 'quantity') ?? at(l, 'goodQuantity') ?? '';

/** 单据每行的品名和数量（生产任务只有一行产品） */
function documentLines(stockOf: StockOf, doc: Row): Line[] {
  if (doc.kind === 'task') return [{ label: '产品', value: (doc.productName || '') + ' ' + doc.quantity + ' ' + (doc.unit || '') }];
  return listOf(doc.lines).map((l, i) => ({
    label: '第 ' + (i + 1) + ' 行',
    value: [lineName(stockOf, l), lineQuantity(l), lineUnit(stockOf, l, doc.unit)].filter((v) => v !== '').join(' '),
  }));
}

/** 新建的单据一行里每行的摘要：品名、数量，到货另写拒收、入库 */
function lineBrief(stockOf: StockOf, l: unknown, docUnit: unknown) {
  const unit = lineUnit(stockOf, l, docUnit),
    u = unit ? ' ' + unit : '';
  const name = lineName(stockOf, l);
  const quantity = at(l, 'quantity'),
    rejected = at(l, 'rejectedQuantity'),
    stocked = at(l, 'stockedQuantity');
  const extra = [
    rejected != null && Number(rejected) ? fieldRegistry.short('rejectedQuantity') + ' ' + rejected + u : '',
    stocked != null && stocked !== quantity ? '入库 ' + stocked + u : '',
  ].filter(Boolean);
  return name + ' ' + (quantity ?? at(l, 'goodQuantity') ?? '') + u + (extra.length ? '（' + extra.join('，') + '）' : '');
}
/** 新建的单据的摘要：每行品名和数量（生产任务写产品和数量） */
function documentBrief(stockOf: StockOf, row: Row) {
  if (row.kind === 'task') return (row.productName || '') + ' ' + row.quantity + ' ' + (row.unit || '');
  return listOf(row.lines)
    .map((l) => lineBrief(stockOf, l, row.unit))
    .join('；');
}

/** 人能改的字段：参数结构的字段，明细（lines）和完工单的领料（materials）另列 */
const editable = (top: object, lines: object[]) => ({ top: Object.keys(top), lines: lines.flatMap((s) => Object.keys(s)) });
const editableOf: Record<FlowKind, CardKind['editable']> = {
  arrival: editable(arrivalSchema.shape, [arrivalSchema.shape.lines.element.shape]),
  task: editable(taskSchema.shape, []),
  production: editable(productionSchema.shape, [productionSchema.shape.materials.element.shape]),
  delivery: editable(deliverySchema.shape, [deliverySchema.shape.lines.element.shape]),
};

/**
 * 一种单据：按编号读（不看种类）；新建的还没占号，标题写种类、客户或供应商和每行摘要；作为目标时更正送货单、完工单
 * 逐行写更正前后（取自预览），别的列原单每行；改生产任务的卡片另绑定待入库的完工单。
 */
const documentCard = (kind: FlowKind): CardKind => ({
  kind,
  archivedAs: flowEntity(kind),
  owns: (row) => row.kind === kind,
  read: (ctx, id) => documentRow(ctx.store, id),
  title: (row) => flowDocNames[kind] + ' ' + (row.number || row.id) + inParens(partyOf(row)),
  fresh: (ctx, row) => {
    const brief = documentBrief(stockReader(ctx.store), row);
    return flowDocNames[kind] + inParens(partyOf(row)) + (brief ? '：' + brief : '');
  },
  lines: (ctx, row) => documentLines(stockReader(ctx.store), row),
  detail: (ctx, plan, before) => correctionCardLines(plan) ?? documentLines(stockReader(ctx.store), before),
  versions: (store) =>
    kind === 'task' ? [...documentVersions(store, kind), ...pendingCompletionVersions(store)] : documentVersions(store, kind),
  editable: editableOf[kind],
});

/** 采购退货：按退货单读；新建的只写“采购退货” */
const returnCard: CardKind = {
  kind: 'purchase_return',
  read: (ctx, id) => new PurchaseReturns(ctx.store).get(id),
  title: (row) => '采购退货 ' + row.number,
  fresh: () => '采购退货',
};

/** 卡片按目录先后认没写模块的方案：四种单据排在前面（送货单也有客户和明细，先按种类认） */
export const flowCards: readonly CardKind[] = [
  documentCard('arrival'),
  documentCard('task'),
  documentCard('production'),
  documentCard('delivery'),
  returnCard,
];
