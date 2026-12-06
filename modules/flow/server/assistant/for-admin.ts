// 只管：单据流转交给数据管理的东西拼成一份（server/index.ts 标注成插座 flowForAdmin）：助手的 records.* 读、存单据用的
// 单据服务，按状态筛单据的两个比法（和列表的状态筛选同一份）。
import type { Store } from '../../../core/server/index.js';
import { matchesFlowSaying, matchesFlowStatus } from '../../shared/physical-flow.js';
import { FlowService } from '../rules/service.js';

export const forAdmin = {
  documents: (store: Store) => new FlowService(store),
  matchesFlowStatus,
  matchesFlowSaying,
};
