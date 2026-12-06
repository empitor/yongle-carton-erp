/**
 * 插座 salesForOverview（服务端）：客户产品订单交给业务总览服务端的：订单关联记录里的唛头，经营概况按订单列表的筛选读地址参数。
 * 前端的叫 salesWebForOverview，在 web/sockets/，两边各管各的。实现（server/index.ts）标注这个类型；验收测试在 modules/sales/tests/sockets/。
 */
import type { Store } from '../../../core/server/index.js';
import type { ProductMark } from '../../shared/mark-api.js';

export type SalesForOverview = {
  /** 这几个产品下挂的唛头（去重后按唛头编号排；空的不读） */
  productMarks: (store: Store, productIds: number[]) => ProductMark[];
  /** 地址参数原样收成键值（不是对象就报错），再交给订单列表的筛选读法 */
  listFields: (query: unknown) => Record<string, unknown>;
};
