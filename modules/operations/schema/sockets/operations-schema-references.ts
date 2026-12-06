/**
 * 插座 operationsSchemaReferences：采购库存给别的模块建外键用的主键写法（单据流转、单据导出的建表里写 REFERENCES …）。
 * 实现（schema/references.ts）标注这个类型；验收测试在 modules/operations/tests/sockets/。
 */

export type OperationsSchemaReferences = {
  /** 供应商 */
  readonly supplier: 'suppliers(id)';
  /** 采购单 */
  readonly purchase: 'purchases(id)';
  /** 采购明细 */
  readonly purchaseLine: 'purchase_lines(id)';
  /** 库存品 */
  readonly stock: 'stock_items(id)';
  /** 订货单 */
  readonly batch: 'order_batches(id)';
};
