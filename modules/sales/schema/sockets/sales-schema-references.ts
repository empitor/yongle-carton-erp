/**
 * 插座 salesSchemaReferences：别的模块建表时外键引用客户产品订单的哪张表的哪一列（采购库存、单据流转、识别导入共用）。
 * 实现（schema/references.ts，经 schema/index.ts 出去）标注这个类型；验收测试在 modules/sales/tests/sockets/。
 */
export type SalesSchemaReferences = {
  /** 客户 */
  readonly customer: string;
  /** 客户的收货厂区 */
  readonly site: string;
  /** 产品 */
  readonly product: string;
  /** 订单 */
  readonly order: string;
  /** 订单明细 */
  readonly orderLine: string;
};
