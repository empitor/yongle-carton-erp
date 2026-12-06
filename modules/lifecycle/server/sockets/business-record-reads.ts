/**
 * 形状（不是插座）：按类型读六类档案，lifecycleForAdmin 和 lifecycleForOverview 的 businessRecords 共用。
 * 读客户、产品、订单、供应商、采购单、库存品：给了编号只读这几条（空的不读），不给读全部；没登记读法就报错
 */
import type { Store } from '../../../core/server/index.js';
import type { BusinessRecordOf, RecordEntity } from '../../shared/record-types.js';

export type BusinessRecordReads = <E extends RecordEntity>(
  store: Store,
  entity: E,
  ids?: readonly number[],
  includeArchived?: boolean,
) => BusinessRecordOf[E][];
