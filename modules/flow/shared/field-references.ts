/** 指向单据流转的栏目。更正的原单由更正业务写入。 */
export const flowFieldReferences = {
  taskId: { table: 'flow_documents', picker: 'task', history: 'flow' },
  correctionOf: { table: 'flow_documents', history: 'flow' },
  sourceId: { table: 'flow_sources', picker: 'source' },
} as const;
