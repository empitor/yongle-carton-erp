/**
 * 插座 salesForFinanceFacts：客户产品订单交给财务取数服务端的：客户名和没归档的客户选项、订单的客户，日期段里算数的订单表头。
 * 都不改数据。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/sales/tests/sockets/。
 */
import type { DatabaseSync } from 'node:sqlite';
import type { CustomerNames, OrderCustomers } from './shared-reads.js';

export type SalesForFinanceFacts = {
  customerNames: CustomerNames;
  /** 没归档的客户（编号和名字），新建的排前面 */
  customerOptions: (db: DatabaseSync) => { id: number; name: string }[];
  orderCustomers: OrderCustomers;
  /** 下单日期在 from 到 to 之间、算数的订单表头（待确认、已取消的不算），按编号排 */
  ordersBetween: (
    db: DatabaseSync,
    from: string,
    to: string,
  ) => { id: number; number: string; order_date: string; customer_name: string; total_cents: number; status: string }[];
};
