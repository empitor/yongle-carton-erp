/**
 * 插座 lifecycleForOverview：删除归档交给业务总览服务端的（记录详情的上下文按类型读档案）。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/lifecycle/tests/sockets/。
 */
import type { BusinessRecordReads } from './business-record-reads.js';

export type LifecycleForOverview = {
  /** 按类型读客户、产品、订单、供应商、采购单、库存品（形状见 business-record-reads.ts） */
  businessRecords: BusinessRecordReads;
};
