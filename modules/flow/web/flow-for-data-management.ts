// 数据管理页面改单据用的几样（插座 flowDocuments 的 dataManagement），只有页面用
import { deliverySites } from '../shared/delivery-plan';
import { flowFieldReferences } from '../shared/field-references';
import { confirmedNames, flowStates, pendingLabels } from '../shared/physical-flow';
import type { FlowKind } from '../shared/index';
import type { FlowDocuments } from './sockets/flow-documents';

/**
 * 数据管理改单据状态的下拉、存的状态一个词说清（不看进度）：待核对按单据说（待入库、待送货），
 * 已确认按种类（已入库、已出库、已下达），已取消，已撤销。用的都是页面上已有的词。
 */
function storedFlowStatusName(kind: FlowKind, status: string) {
  if (status === 'draft') return pendingLabels[kind] || flowStates.draft;
  if (status === 'confirmed') return confirmedNames[kind];
  return flowStates[status] || status;
}

export const flowForDataManagement: FlowDocuments['dataManagement'] = {
  deliverySites,
  flowStates,
  pendingLabels,
  storedFlowStatusName,
  references: flowFieldReferences,
};
