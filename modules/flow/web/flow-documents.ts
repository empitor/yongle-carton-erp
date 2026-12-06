// 读写单据和单据的叫法，经 index.ts 对外：识别导入的到货单、数据管理和业务总览用。只引请求和文字，不带窗口
import { confirmPreview, createFlow, previewFlow, readFlow, updateFlow } from './flow-api';
import { flowForDataManagement } from './flow-for-data-management';
import { confirmedMessage, correctLabel, infoSavedMessage, isCorrectable } from './flow-words';
import { flowStatusTone } from './status-tone';
import type { FlowDocuments } from './sockets/flow-documents';

export const flowDocuments: FlowDocuments = {
  readFlow,
  createFlow,
  updateFlow,
  previewFlow,
  confirmPreview,
  confirmedMessage,
  isCorrectable,
  correctLabel,
  infoSavedMessage,
  statusTone: flowStatusTone,
  dataManagement: flowForDataManagement,
};
