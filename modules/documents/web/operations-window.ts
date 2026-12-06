import { operationsWebForDocuments as operationsWebForDocumentsSocket } from '../../operations/web/index.js';

/*
 * 采购库存前端窗口：单据导出前端用插座 operationsWebForDocuments 只经这个文件，别的文件从这里取；只露真在用的成员。
 * 检查 tests/checks/module-socket-windows.test.ts 守着（窗口登记在 module-socket-windows.ts 的 socketWindows）。
 */
export const operationsWebForDocuments: Pick<typeof operationsWebForDocumentsSocket,
  | 'OrderSheetRow' | 'batchAfterSave' | 'draftOrderBatch' | 'rowDrafts' | 'scheduleBody' | 'scheduleOrderBatch' | 'scheduleProblem'
> = operationsWebForDocumentsSocket;
