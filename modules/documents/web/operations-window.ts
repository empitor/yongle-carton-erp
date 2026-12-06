import { operationsOrderBatches as operationsOrderBatchesSocket, operationsParts as operationsPartsSocket } from '../../operations/web/index.js';

/*
 * 采购库存前端窗口：单据导出前端用插座 operationsOrderBatches、operationsParts 只经这个文件，别的文件从这里取；只露真在用的成员。
 * 检查 tests/checks/module-socket-windows.test.ts 守着（窗口登记在 module-socket-windows.ts 的 socketWindows）。
 */
export const operationsOrderBatches: Pick<typeof operationsOrderBatchesSocket,
  | 'batchAfterSave' | 'draftOrderBatch' | 'scheduleOrderBatch'
> = operationsOrderBatchesSocket;

export const operationsParts: Pick<typeof operationsPartsSocket,
  | 'OrderSheetRow' | 'rowDrafts' | 'scheduleBody' | 'scheduleProblem'
> = operationsPartsSocket;
