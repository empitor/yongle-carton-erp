// 只管：确认卡片上采购库存的记录怎么写（插座 operationsForAssistant 的 cards）：采购单、库存品、供应商、订货单——
// 读一条（和助手查记录读到的同一个样子）、标题、新建时的标题、采购单每行、订货单的到货安排和登记到货、
// 库存从多少变成多少、版本号、人能改的字段。助手的卡片内核按 kind 找到它们来写卡片。
import type { Store, toolKit } from '../../../core/server/index.js';
import { fieldRegistry, isRecord, quantityString } from '../../../core/shared/index.js';
import { nameWithCustomer } from '../../../sales/shared/index.js';
import { operationsDeletion, purchaseSchema, stockItemSchema, stockKind, supplierSchema } from '../../shared/index.js';
import { namedVersions, numberedVersions, stockVersions } from '../ledger/lookups.js';
import { OperationsService } from '../service.js';
import type { OperationsToolContext as ToolContext } from '../sockets/operations-for-assistant.js';
import { orderBatchRow } from './order-batch.js';

type Row = Record<string, unknown>;
type Line = toolKit.CardLine;
type CardKind = toolKit.RecordCardKind<ToolContext>;

const { operationsRecordNames: names } = operationsDeletion;
/** 不定形的值按名字取字段、当数组用：不是对象、不是数组都当没有 */
const at = (value: unknown, key: string): unknown => (isRecord(value) ? value[key] : undefined);
const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const inParens = (v: unknown) => (v ? '（' + v + '）' : '');
const partyOf = (row: Row) => row.customerName || row.supplierName || '';
const customerText = (row: Row) => (typeof row.customerName === 'string' ? row.customerName : undefined);
/** 人能改的字段：参数结构的字段，明细（lines）另列 */
const editable = (top: object, lines: object[]) => ({ top: Object.keys(top), lines: lines.flatMap((s) => Object.keys(s)) });
/** 档案、采购单读出来带上归档标记（和助手查记录读到的同一个样子） */
const withArchived = (store: Store, table: 'suppliers' | 'purchases', row: Row | undefined) =>
  row && { ...row, archived: store.archived(table, Number(row.id)) };

/** 库存从多少变成多少（库存品的净变化，千分之一的单位） */
function stockLines(store: Store, moves: readonly { item: number; delta: number }[]): Line[] {
  const ops = new OperationsService(store);
  return moves
    .filter((m) => m.delta)
    .map((m) => {
      const item = ops.items(true, m.item)[0] || { name: '库存品', unit: '', kind: 'raw' as const, customerName: undefined },
        labelName = nameWithCustomer(item.name, item.kind === 'finished' ? item.customerName : undefined),
        before = ops.balance(m.item),
        unit = item.unit ? ' ' + item.unit : '';
      return {
        label: '库存',
        value: labelName + '：' + quantityString(before) + unit + ' → ' + quantityString(before + m.delta) + unit + '（' + (m.delta > 0 ? '加 ' : '减 ') + quantityString(Math.abs(m.delta)) + unit + '）',
      };
    });
}

const scheduleText = (s: unknown) => {
  const list = listOf(s);
  return list.length ? list.map((x) => at(x, 'quantity') + ' 在 ' + (at(x, 'dueDate') || '日期待定') + ' 前').join('；') : '日期待定';
};
/** 到货安排比前后用：每段的日期和数量 */
const schedulePlan = (s: unknown) => JSON.stringify(listOf(s).map((e) => [at(e, 'dueDate'), at(e, 'quantity')]));
/** 订货单两张卡片：每行的到货安排、已到多少前后；登记到货另写这次实到、拒收、入库、日期和供应商送货单号 */
function batchLines(plan: toolKit.ToolPlan, before: Row, after: Row): Line[] {
  const out: Line[] = [];
  const oldRows = listOf(before.rows);
  listOf(after.rows).forEach((row, i) => {
    const old = oldRows[i] || {},
      name = '第 ' + at(row, 'row') + ' 行（' + at(row, 'name') + '）';
    if (schedulePlan(at(old, 'schedule')) !== schedulePlan(at(row, 'schedule')))
      out.push({ label: name + ' 到货安排', value: scheduleText(at(old, 'schedule')) + ' → ' + scheduleText(at(row, 'schedule')) });
    if (at(old, 'received') !== at(row, 'received'))
      out.push({ label: name + ' 已到', value: at(old, 'received') + ' → ' + at(row, 'received') + ' ' + (at(row, 'unit') || '') });
  });
  const input = plan.tool === 'order_batch.receive' ? at(plan.args, 'input') : null;
  if (input) out.push(...receivedLines(input, oldRows));
  return out;
}
/** 登记到货这一次：每行实到、拒收、入库（按行键或行号对回订货单的行），到货日期和供应商送货单号 */
function receivedLines(input: unknown, oldRows: unknown[]): Line[] {
  const out: Line[] = [];
  for (const r of listOf(at(input, 'rows'))) {
    const key = at(r, 'key') ?? at(r, 'rowKey');
    const row = oldRows.find((x) => at(x, 'key') === key) ?? oldRows[Number(at(r, 'row')) - 1];
    const unit = at(row, 'unit') ? ' ' + at(row, 'unit') : '';
    const stocked = at(r, 'stockedQuantity');
    out.push({
      label: '本次到货' + (row ? '（' + at(row, 'name') + '）' : ''),
      value:
        '实到 ' + at(r, 'quantity') + unit +
        '，' + fieldRegistry.short('rejectedQuantity') + ' ' + (at(r, 'rejectedQuantity') ?? '0') + unit +
        (stocked != null ? '，' + fieldRegistry.short('stockedQuantity') + ' ' + stocked + unit : ''),
    });
  }
  if (at(input, 'date')) out.push({ label: fieldRegistry.label('date', { record: 'arrival' }), value: String(at(input, 'date')) });
  if (at(input, 'reference')) out.push({ label: fieldRegistry.label('reference'), value: String(at(input, 'reference')) });
  return out;
}

/** 采购单：有供应商和明细的方案按它认；新建的写供应商不写单号；流程类卡片列每行品名数量 */
const purchaseCard: CardKind = {
  kind: 'purchases',
  owns: (row) => row.supplierId != null && Array.isArray(row.lines),
  read: (ctx, id) => withArchived(ctx.store, 'purchases', new OperationsService(ctx.store).views.purchases(true, [id])[0]),
  title: (row) => names.purchases + ' ' + row.number + inParens(partyOf(row)),
  fresh: (_ctx, row) => names.purchases + inParens(partyOf(row)),
  lines: (_ctx, row) =>
    listOf(row.lines).map((l, i) => ({
      label: '第 ' + (i + 1) + ' 行',
      value: [at(l, 'name') || '', at(l, 'quantity') ?? '', at(l, 'unit') || ''].filter((v) => v !== '').join(' '),
    })),
  versions: (store) => numberedVersions(store, 'purchases'),
  editable: editable(purchaseSchema.shape, [purchaseSchema.shape.lines.element.shape]),
};

/** 库存品：原材料、成品按方案里的种类认；库存从多少变成多少由它写，余额变了不另说“跟着更新” */
const stockCard: CardKind = {
  kind: 'stock_items',
  owns: (row) => stockKind.values.some((k) => k === row.kind),
  read: (ctx, id) => new OperationsService(ctx.store).views.items(true, id)[0],
  title: (row) =>
    (row.kind === 'raw' ? '原材料 ' : '成品库存 ') +
    nameWithCustomer(String(row.name || row.id), row.kind === 'finished' ? customerText(row) : undefined),
  quantities: (ctx, moves) => stockLines(ctx.store, moves),
  versions: (store, variant) => stockVersions(store, stockKind.values.find((k) => k === variant)),
  editable: editable(stockItemSchema.shape, []),
};

const supplierCard: CardKind = {
  kind: 'suppliers',
  read: (ctx, id) => withArchived(ctx.store, 'suppliers', new OperationsService(ctx.store).suppliers(true, [id])[0]),
  title: (row) => names.suppliers + ' ' + (row.name || row.number || row.id),
  versions: (store) => namedVersions(store, 'suppliers'),
  editable: editable(supplierSchema.shape, []),
};

/**
 * 订货单：按给模型看的样子读（每行带行键）；新建的写供应商，连带新建时跟上每行订了多少；
 * 作为目标时写每行到货安排和已到前后、登记到货这一次，改了什么由这几行写清
 */
const batchCard: CardKind = {
  kind: 'order_batch',
  read: (ctx, id) => orderBatchRow(ctx.store, id),
  title: (row) => '订货单 ' + (row.number || row.id) + inParens(row.supplierName),
  fresh: (_ctx, row) => '订货单' + inParens(partyOf(row)),
  brief: (row) =>
    listOf(row.rows)
      .map((r) => at(r, 'name') + ' ' + at(r, 'ordered') + (at(r, 'unit') ? ' ' + at(r, 'unit') : ''))
      .join('；'),
  detail: (_ctx, plan, before, after) => batchLines(plan, before, after),
  describesChanges: true,
};

/** 采购单排在库存品前面：没写模块的方案先按供应商和明细认采购单 */
export const operationsCards: readonly CardKind[] = [purchaseCard, stockCard, supplierCard, batchCard];
