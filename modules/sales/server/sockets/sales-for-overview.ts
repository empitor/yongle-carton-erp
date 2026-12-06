/**
 * 插座 salesForOverview（服务端）：客户产品订单交给业务总览服务端的：订单关联记录里的唛头，经营概况按订单列表的筛选读地址参数、
 * 读这段时间的订单和数待办逾期，今日页要读的订单编号；读客户、产品、订单和进度，按客户、产品圈订单（几家都有的读法，形状在 shared-reads.ts）。
 * 前端的叫 salesWebForOverview，在 web/sockets/，两边各管各的。实现（server/index.ts）标注这个类型；验收测试在 modules/sales/tests/sockets/。
 */
import type { z } from 'zod';
import type { Store } from '../../../core/server/index.js';
import type { TrackedOrder, orderQuerySchema } from '../../shared/index.js';
import type { ProductMark } from '../../shared/mark-api.js';
import type { OrderIdsFor, SalesRecords, TrackOrders } from './shared-reads.js';

/** 订单列表的筛选（地址里的那套，校验过的） */
type OrderQuery = z.output<typeof orderQuerySchema>;

export type SalesForOverview = {
  records: SalesRecords;
  trackOrders: TrackOrders;
  orderIdsFor: OrderIdsFor;
  /** 按订单列表的筛选读这段时间的订单（带进度，归档的也读，只是起始日前的归档订单不算），和归档订单的编号 */
  periodOrders: (store: Store, f: OrderQuery) => { rows: TrackedOrder[]; archivedIds: ReadonlySet<number> };
  /** 没归档的订单里待处理（还能送的）、其中逾期的、算历史的张数（date 是今天） */
  openOrderCounts: (store: Store, date: string, archivedIds: ReadonlySet<number>) => { pending: number; overdue: number; history: number };
  /** 今日页要读的订单编号：没归档、还能送的，和 from 起下单的（归档的也算） */
  todayOrderIds: (store: Store, from: string) => number[];
  /** 这几个产品下挂的唛头（去重后按唛头编号排；空的不读） */
  productMarks: (store: Store, productIds: number[]) => ProductMark[];
  /** 地址参数原样收成键值（不是对象就报错），再交给订单列表的筛选读法 */
  listFields: (query: unknown) => Record<string, unknown>;
};
