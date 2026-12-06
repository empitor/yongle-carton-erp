// 交给单据导出前端的（插座 sockets/operations-web-for-documents.ts），经 index.ts 对外：排订货单、改到货安排的请求，订货单的一行和排到货的草稿
import { rowDrafts, scheduleBody, scheduleProblem } from './BatchSchedule';
import { batchAfterSave, draftOrderBatch, scheduleOrderBatch } from './order-batch-api';
import OrderSheetRow from './OrderSheetRow';
import type { OperationsWebForDocuments } from './sockets/operations-web-for-documents';

export const operationsWebForDocuments: OperationsWebForDocuments = {
  draftOrderBatch,
  scheduleOrderBatch,
  batchAfterSave,
  OrderSheetRow,
  rowDrafts,
  scheduleBody,
  scheduleProblem,
};
