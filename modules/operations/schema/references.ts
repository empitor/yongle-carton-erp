/** 其他模块建外键时引用这些档案和明细的主键。 */
export const operationsSchemaReferences = {
  supplier: 'suppliers(id)',
  purchase: 'purchases(id)',
  purchaseLine: 'purchase_lines(id)',
  stock: 'stock_items(id)',
  batch: 'order_batches(id)',
} as const;
