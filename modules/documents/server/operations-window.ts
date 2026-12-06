import { operationsForDocuments as operationsForDocumentsSocket } from '../../operations/server/index.js';

/*
 * 采购库存窗口：单据导出用插座 operationsForDocuments 只经这个文件，别的文件从这里取；只露真在用的成员。
 * 检查 tests/checks/module-socket-windows.test.ts 守着（窗口登记在 module-socket-windows.ts 的 socketWindows）。
 */
const {
  batchNumbers, batches, defaultSchedule, purchaseLinesOf, stock, toScheduleEntries,
} = operationsForDocumentsSocket;
export const operationsForDocuments = {
  batchNumbers, batches, defaultSchedule, purchaseLinesOf, stock, toScheduleEntries,
};
