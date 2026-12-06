/**
 * 插座 salesForFlow：客户产品订单交给单据流转服务端的只读。单据流转交给助手的送货、生产试算和登记完工的卡片版本戳用。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/sales/tests/sockets/。
 */
import type { Store } from '../../../core/server/index.js';
import type { Customer, Product, TrackedOrder } from '../../shared/index.js';

export type SalesForFlow = {
  /** 全部没归档的产品 */
  products: (store: Store) => Product[];
  /** 按编号读客户（归档的也读） */
  customers: (store: Store, ids: readonly number[]) => Customer[];
  /** 按编号读订单并补上送货、订料进度（和订单列表同一份） */
  trackedOrders: (store: Store, ids: readonly number[]) => TrackedOrder[];
};
