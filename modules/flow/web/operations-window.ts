import { operationsOrderBatches as operationsOrderBatchesSocket, operationsParts as operationsPartsSocket, operationsCatalogReads as operationsCatalogReadsSocket } from '../../operations/web/index.js';

/*
 * 采购库存前端窗口：单据流转前端用插座 operationsOrderBatches、operationsParts、operationsCatalogReads 只经这个文件，别的文件从这里取；只露真在用的成员。
 * 检查 tests/checks/module-socket-windows.test.ts 守着（窗口登记在 module-socket-windows.ts 的 socketWindows）。
 */
export const operationsOrderBatches: Pick<typeof operationsOrderBatchesSocket,
  | 'batchForPurchase' | 'readOrderBatch' | 'readOrderBatches' | 'receiveOrderBatch'
> = operationsOrderBatchesSocket;

export const operationsParts: Pick<typeof operationsPartsSocket, 'finishedStockByProduct' | 'statusTone'> = operationsPartsSocket;

export const operationsCatalogReads: Pick<typeof operationsCatalogReadsSocket, 'catalog' | 'findPurchases' | 'readPurchase'> = operationsCatalogReadsSocket;
