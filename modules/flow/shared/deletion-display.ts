import { isFlowKind, type FlowKind } from './flow-kinds.js';
import { flowNames } from './flow-display.js';
import { salesDeletion } from '../../sales/shared/index.js';

const FLOW_DOCUMENT_TABLE = 'flow_documents' as const;

const flowDeletionTables = {
  [FLOW_DOCUMENT_TABLE]: {
    label: '业务单据',
    alarming: true,
    headlineRank: 60,
    kindLabel: (kind?: string) => isFlowKind(kind) ? flowNames[kind] : undefined,
    fieldNotes: { order_id: { before: '不再记给', table: salesDeletion.orderTable, after: '生产', whenKind: 'task' } },
  },
  flow_refs: { label: '单据关联', internal: true },
  flow_receipt_keys: { label: '收货编号关联', internal: true },
  flow_file_uses: { label: '原件关联', internal: true },
  purchase_returns: { label: '采购退货', measure: '笔' },
} as const;

const flowDeletionFields = {
  task_id: flowNames.task,
  document: '单据内容里的引用',
  correction_of: '更正的原单',
  replaced_by: '替代它的单据',
};

const flowDeletionOrder: readonly FlowKind[] = ['task', 'production', 'arrival', 'delivery'];

const flowFieldNotes = {
  task_id: { before: '不再挂', table: FLOW_DOCUMENT_TABLE, kind: 'task' },
  correction_of: '不再关联更正的原单',
  replaced_by: '不再关联替代它的单据',
} as const;

export const flowDeletion = {
  table: FLOW_DOCUMENT_TABLE, tables: flowDeletionTables, fields: flowDeletionFields, fieldNotes: flowFieldNotes,
  order: flowDeletionOrder,
  inventoryDocuments: {
    kindOf: (row?: Readonly<Record<string, unknown>>) => row?.kind,
    countsWhenKept: (row: Readonly<Record<string, unknown>>) => row.kind !== 'task',
  },
};
