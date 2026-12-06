import { flowForFinanceFacts as flowForFinanceFactsSocket } from '../../flow/server/index.js';

/*
 * 单据流转窗口：财务取数用插座 flowForFinanceFacts 只经这个文件，别的文件从这里取；只露真在用的成员。
 * 检查 tests/checks/module-socket-windows.test.ts 守着（窗口登记在 module-socket-windows.ts 的 socketWindows）。
 */
export const flowForFinanceFacts: Pick<typeof flowForFinanceFactsSocket,
  | 'changedDocuments' | 'documentHeads' | 'documentTexts' | 'documentsByIds' | 'financeContract'
  | 'hasConfirmedReturn' | 'readReturnLines' | 'returnRows' | 'reversedArrivalLinks'
> = flowForFinanceFactsSocket;
