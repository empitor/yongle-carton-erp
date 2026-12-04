const stockRef = { table: 'stock_items', picker: 'stock_items', history: 'stock_items' } as const;

/** 指向采购库存档案或明细的栏目，供编辑窗选值和修改历史补名。 */
export const operationsFieldReferences = {
  supplierId: { table: 'suppliers', picker: 'suppliers', history: 'suppliers' },
  stockId: stockRef,
  stockItemId: stockRef,
  finishedStockId: stockRef,
  purchaseLineId: { table: 'purchase_lines', picker: 'purchaseLines' },
  orderBatchId: { table: 'order_batches', picker: 'batch' },
} as const;
