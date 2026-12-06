import { operationsForFinanceFacts as operationsForFinanceFactsSocket } from '../../operations/server/index.js';

/*
 * 采购库存窗口：财务取数用插座 operationsForFinanceFacts 只经这个文件，别的文件从这里取；只露真在用的成员。
 * 检查 tests/checks/module-socket-windows.test.ts 守着（窗口登记在 module-socket-windows.ts 的 socketWindows）。
 */
export const operationsForFinanceFacts: Pick<typeof operationsForFinanceFactsSocket,
  | 'adjustmentHeads' | 'adjustmentIdsThrough' | 'adjustmentTexts' | 'balances' | 'changedAdjustments'
  | 'deliverySourceIds' | 'deliveryTotals' | 'latestReversalDates' | 'maxMovementRowid' | 'movements'
  | 'originalMovements' | 'purchaseLines' | 'reversalsThrough' | 'supplierNames' | 'supplierOptions'
> = operationsForFinanceFactsSocket;
