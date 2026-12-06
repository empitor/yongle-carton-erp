/**
 * 形状（不是插座）：按引用的记录找单据，flowForAdmin 和 flowForOverview 的 referencingDocuments 共用。
 * 这种单据里引用了这些客户、供应商、订单、采购明细或生产任务的编号
 */
import type { Store } from '../../../core/server/index.js';
import type { FlowKind } from '../../shared/index.js';

export type ReferencingDocuments = (
  store: Store, kind: FlowKind, column: 'customer_id' | 'supplier_id' | 'order_id' | 'purchase_line_id' | 'task_id', ids: readonly number[],
) => number[];
