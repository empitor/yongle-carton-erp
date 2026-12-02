import { isFlowKind, type FlowKind } from './flow-kinds.js';
import { flowNames } from './flow-display.js';

const FLOW_DOCUMENT_TABLE = 'flow_documents';

const flowDeletionTables = {
  [FLOW_DOCUMENT_TABLE]: {
    label: '业务单据',
    alarming: true,
    kindLabel: (kind?: string) => isFlowKind(kind) ? flowNames[kind] : undefined,
  },
  flow_refs: { label: '单据关联', internal: true },
  flow_receipt_keys: { label: '收货编号关联', internal: true },
  flow_file_uses: { label: '原件关联', internal: true },
  purchase_returns: { label: '采购退货', measure: '笔' },
};

const flowDeletionFields = {
  task_id: flowNames.task,
  document: '单据内容里的引用',
  correction_of: '更正的原单',
  replaced_by: '替代它的单据',
};

const flowDeletionOrder: readonly FlowKind[] = ['task', 'production', 'arrival', 'delivery'];

export const flowDeletion = {
  table: FLOW_DOCUMENT_TABLE, tables: flowDeletionTables, fields: flowDeletionFields, order: flowDeletionOrder,
};
