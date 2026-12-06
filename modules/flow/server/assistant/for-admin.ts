// 只管：单据流转交给数据管理的东西拼成一份（server/index.ts 标注成插座 flowForAdmin）：助手的 records.* 读、存单据和
// 数据管理命令用的单据服务，单据归档、只改说明，按状态筛单据的两个比法（和列表的状态筛选同一份）。
import type { Store } from '../../../core/server/index.js';
import { matchesFlowStatus } from '../../shared/physical-flow.js';
import { matchesFlowSaying } from './flow-sayings.js';
import { documentInfoFields, updateDocumentInfo } from '../correction/document-info.js';
import { archiveFlowDocuments } from '../documents/archive.js';
import { FlowService } from '../rules/service.js';

export const forAdmin = {
  documents: (store: Store) => new FlowService(store),
  archiveFlowDocuments: (store: Store, raw: unknown, who: Parameters<typeof archiveFlowDocuments>[2]) =>
    archiveFlowDocuments(new FlowService(store), raw, who),
  updateDocumentInfo,
  documentInfoFields,
  matchesFlowStatus,
  matchesFlowSaying,
};
