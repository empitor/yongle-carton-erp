/**
 * 插座 salesForImport：客户产品订单交给识别导入服务端的读法（助手里的订单导入命令按它读客户、产品和导入出来的订单）。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/sales/tests/sockets/。
 */
import type { Store } from '../../../core/server/index.js';
import type { Customer, Order, Product, TrackedOrder } from '../../shared/index.js';

export type SalesForImport = {
  /** 按业务库读客户、产品、订单，和客户产品订单页面同一份读法；includeArchived 不给是不含归档的，ids 给了只读这几个产品 */
  records: (store: Store) => {
    products: (includeArchived?: boolean, ids?: readonly number[]) => Product[];
    customer: (id: number, includeArchived?: boolean) => Customer | undefined;
    order: (id: number, includeArchived?: boolean) => Order | undefined;
  };
  /** 一张订单带上送货和备料进度（和订单页同一份）；没有这张是 undefined */
  trackedOrder: (store: Store, id: number, includeArchived?: boolean) => TrackedOrder | undefined;
};
