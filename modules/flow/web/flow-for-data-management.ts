// 数据管理页面改单据用的几样（插座 flowDocuments 的 dataManagement），只有页面用
import { deliverySites } from '../shared/delivery-plan';
import { flowFieldReferences } from '../shared/field-references';
import { flowStates, pendingLabels, storedFlowStatusName } from '../shared/physical-flow';
import type { FlowDocuments } from './sockets/flow-documents';

export const flowForDataManagement: FlowDocuments['dataManagement'] = {
  deliverySites,
  flowStates,
  pendingLabels,
  storedFlowStatusName,
  references: flowFieldReferences,
};
