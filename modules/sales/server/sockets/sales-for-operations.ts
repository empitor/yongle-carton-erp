/**
 * 插座 salesForOperations：客户产品订单交给采购库存服务端的：采购单、库存品读客户、产品、订单和名字、单号，
 * 按客户、产品圈订单，产品归谁和客户的产品，助手卡片版本戳要的档案版本号，删除计算里的编号，整张采购单的到货进度。
 * 都不改数据。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/sales/tests/sockets/。
 */
import type { Store } from '../../../core/server/index.js';
import type {
  CustomerNames, DeletionIds, FulfillmentSummary, OrderIdsFor, OrderNumbers, ProductOwners, SalesRecords,
} from './shared-reads.js';

export type SalesForOperations = {
  records: SalesRecords;
  customerNames: CustomerNames;
  orderIdsFor: OrderIdsFor;
  orderNumbers: OrderNumbers;
  productOwners: ProductOwners;
  /** 这家客户的产品编号（含归档） */
  productIdsForCustomer: (store: Store, customerId: number) => number[];
  /** 全部客户或产品的编号、版本、名字和归没归档（1 是归档），按编号排 */
  namedVersions: (store: Store, table: 'customers' | 'products') => { id: number; version: number; name: string; archived: number }[];
  /** 全部订单的编号、版本、单号和归没归档（1 是归档），按编号排 */
  numberedVersions: (store: Store) => { id: number; version: number; number: string; archived: number }[];
  deletionIds: DeletionIds;
  fulfillmentSummary: FulfillmentSummary;
};
