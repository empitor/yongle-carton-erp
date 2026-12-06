/**
 * 插座 lifecycleForOverview：删除归档交给业务总览服务端的（记录详情的上下文按类型读档案）。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/lifecycle/tests/sockets/。
 */
import type { Store } from '../../../core/server/index.js';
import type { BusinessRecordOf, RecordEntity } from '../../shared/record-types.js';

export type LifecycleForOverview = {
  /** 按类型读客户、产品、订单、供应商、采购单、库存品：给了编号只读这几条（空的不读），不给读全部；没登记读法就报错 */
  businessRecords: <E extends RecordEntity>(store: Store, entity: E, ids?: readonly number[], includeArchived?: boolean) => BusinessRecordOf[E][];
};
