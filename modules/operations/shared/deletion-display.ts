import { salesDeletion } from '../../sales/shared/index.js';
import type { movementDirections } from './operations.js';

type Direction = (typeof movementDirections)[number];

export const operationsRecordEntities = ['suppliers', 'purchases', 'stock_items'] as const;
const operationsRecordNames = { suppliers: '供应商', purchases: '采购单', stock_items: '库存品', movements: '流水' };

/** 一组流水里入库、出库各几笔 */
export type Directions = { in: number; out: number };
const movementWord = (d: Directions) =>
  d.in && !d.out ? '入库流水' : d.out && !d.in ? '出库流水' : '出入库流水';

const stockWord = (kinds: readonly string[]) =>
  kinds.length && kinds.every((k) => k === 'finished')
    ? '成品库存'
    : kinds.length && kinds.every((k) => k === 'raw')
      ? '原材料库存'
      : operationsRecordNames.stock_items;

const purchasedForOrder = { before: '不再记给', table: salesDeletion.orderTable, after: '订料' } as const;

const operationsDeletionTables = {
  suppliers: { label: operationsRecordNames.suppliers, measure: '家' },
  purchases: {
    label: operationsRecordNames.purchases, alarming: true, headlineRank: 40,
    inventorySubject: true,
    keptInventoryNote: (subject: string) => '只是不再挂' + subject,
    fieldNotes: { customer_order_id: purchasedForOrder },
  },
  purchase_lines: {
    label: '采购明细', measure: '条', omitFromHeadline: true,
    fieldNotes: { customer_order_id: purchasedForOrder },
  },
  stock_items: {
    label: operationsRecordNames.stock_items,
    inventorySubject: true,
    measure: '个',
    headlineRank: 20,
    kindLabel: (kind?: string) => kind === 'finished' || kind === 'raw' ? stockWord([kind]) : undefined,
    selectionLabel: stockWord,
  },
  stock_movements: {
    label: operationsRecordNames.movements,
    measure: '笔',
    omitFromHeadline: true,
    alarming: true,
    fieldNotes: { customer_order_id: { before: '不再记在', table: salesDeletion.orderTable, after: '名下' } },
    summaryLabel: (direction?: Direction) => movementWord({ in: Number(direction === 'in'), out: Number(direction === 'out') }),
  },
  // 订货批次界面上叫“订货单”。
  order_batches: {
    label: '订货单', headlineRank: 50, keptGroupHeader: true,
    deletedNote: '订货单里已经没有采购单，一起删掉',
  },
  order_batch_purchases: {
    label: '订货单里的采购单', internal: true,
    keptGroup: {
      label: '订货单',
      target: 'purchases',
      note: (name: string, count: number) =>
        '保留，去掉' + (count === 1 ? name : '其中 ' + count + ' 张采购单') + '（订货单里还有别的采购单）',
    },
  },
} as const;

const operationsDeletionFields = {
  purchase_line_id: operationsDeletionTables.purchase_lines.label,
  purchase_id: operationsRecordNames.purchases,
  stock_id: operationsRecordNames.stock_items,
  stock_item_id: operationsRecordNames.stock_items,
  source_id: '来源单据',
  source_kind: '来源单据',
  movements: movementWord({ in: 1, out: 1 }),
  order_batch_id: operationsDeletionTables.order_batches.label,
  schedule: '到货安排',
  supplier_id: operationsRecordNames.suppliers,
};

const unlinkPurchase = { before: '不再挂', table: 'purchases' } as const;
const unlinkStock = { before: '不再对应', table: 'stock_items' } as const;
const keptAsMaintenance = '改成系统维护流水，库存数量不动';
const operationsFieldNotes = {
  purchase_line_id: unlinkPurchase,
  purchase_id: unlinkPurchase,
  stock_id: unlinkStock,
  stock_item_id: unlinkStock,
  supplier_id: { before: '不再关联', table: 'suppliers' },
  source_id: keptAsMaintenance,
  source_kind: keptAsMaintenance,
  movements: (direction?: Direction | 'both') =>
    '去掉已删的' + movementWord({ in: direction === 'out' ? 0 : 1, out: direction === 'in' ? 0 : 1 }),
  order_batch_id: '不再属于删掉的订货单',
  schedule: { before: '到货安排去掉', table: 'purchases', after: '的行' },
} as const;

export const operationsDeletion = {
  tables: operationsDeletionTables, fields: operationsDeletionFields, fieldNotes: operationsFieldNotes,
  movementWord, operationsRecordNames, stockWord, purchaseTable: 'purchases' as const,
};
