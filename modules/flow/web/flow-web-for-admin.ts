// 交给数据管理前端的（插座 sockets/flow-web-for-admin.ts），经 index.ts 对外：数据管理页面改单据用的规则和叫法。只引文字和规则，不带窗口
import { deliverySites } from '../shared/delivery-plan';
import { flowFieldReferences } from '../shared/field-references';
import { confirmedNames, flowStates, pendingLabels } from '../shared/physical-flow';
import type { FlowKind } from '../shared/index';
import { correctLabel, infoSavedMessage, isCorrectable } from './flow-words';
import type { FlowWebForAdmin } from './sockets/flow-web-for-admin';

/**
 * 数据管理改单据状态的下拉、存的状态一个词说清（不看进度）：待核对按单据说（待入库、待送货），
 * 已确认按种类（已入库、已出库、已下达），已取消，已撤销。用的都是页面上已有的词。
 */
function storedFlowStatusName(kind: FlowKind, status: string) {
  if (status === 'draft') return pendingLabels[kind] || flowStates.draft;
  if (status === 'confirmed') return confirmedNames[kind];
  return flowStates[status] || status;
}

export const flowWebForAdmin: FlowWebForAdmin = {
  isCorrectable,
  correctLabel,
  infoSavedMessage,
  deliverySites,
  flowStates,
  pendingLabels,
  storedFlowStatusName,
  references: flowFieldReferences,
};
