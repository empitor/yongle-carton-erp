import { operationsForOverview as operationsForOverviewSocket } from '../../operations/server/index.js';

/*
 * 采购库存窗口：业务总览用插座 operationsForOverview 只经这个文件，别的文件从这里取；只露真在用的成员。
 * 检查 tests/checks/module-socket-windows.test.ts 守着（窗口登记在 module-socket-windows.ts 的 socketWindows）。
 */
export const operationsForOverview: Pick<typeof operationsForOverviewSocket,
  | 'countPurchases' | 'dueSegments' | 'emptyRawIds' | 'finishedIdsOfProducts' | 'openBatches'
  | 'openPurchaseIds' | 'periodPurchaseIds' | 'purchaseOrderLinks' | 'relatedPurchaseIds' | 'stock'
> = operationsForOverviewSocket;
