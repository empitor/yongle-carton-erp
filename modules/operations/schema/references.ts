import type { OperationsSchemaReferences } from './sockets/operations-schema-references.js';

/** 其他模块建外键时引用这些档案和明细的主键（插座 sockets/operations-schema-references.ts）。 */
export const operationsSchemaReferences: OperationsSchemaReferences = {
  supplier: 'suppliers(id)',
  purchase: 'purchases(id)',
  purchaseLine: 'purchase_lines(id)',
  stock: 'stock_items(id)',
  batch: 'order_batches(id)',
};
