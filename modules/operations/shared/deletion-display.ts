export const operationsRecordEntities = ['suppliers', 'purchases', 'stock_items'] as const;
export const operationsRecordNames = { suppliers: '供应商', purchases: '采购单', stock_items: '库存品', movements: '流水' };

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

const operationsDeletionTables = {
  suppliers: { label: operationsRecordNames.suppliers, measure: '家' },
  purchases: { label: operationsRecordNames.purchases, alarming: true },
  purchase_lines: { label: '采购明细', measure: '条', omitFromHeadline: true },
  stock_items: {
    label: operationsRecordNames.stock_items,
    measure: '个',
    kindLabel: (kind?: string) => kind === 'finished' || kind === 'raw' ? stockWord([kind]) : undefined,
    selectionLabel: stockWord,
  },
  stock_movements: {
    label: operationsRecordNames.movements,
    measure: '笔',
    omitFromHeadline: true,
    alarming: true,
    summaryLabel: (direction?: 'in' | 'out') => movementWord({ in: Number(direction === 'in'), out: Number(direction === 'out') }),
  },
  // 订货批次界面上叫“订货单”。
  order_batches: { label: '订货单' },
  order_batch_purchases: { label: '订货单里的采购单', internal: true },
};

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

export const operationsDeletion = {
  tables: operationsDeletionTables, fields: operationsDeletionFields, movementWord, stockWord,
};
