import { operationsWebForOverview as operationsWebForOverviewSocket } from '../../operations/web/index.js';

/*
 * 采购库存前端窗口：业务总览前端用插座 operationsWebForOverview 只经这个文件，别的文件从这里取；只露真在用的成员。
 * 检查 tests/checks/module-socket-windows.test.ts 守着（窗口登记在 module-socket-windows.ts 的 socketWindows）。
 */
export const operationsWebForOverview: Pick<typeof operationsWebForOverviewSocket, 'BatchReceiveButton' | 'OrderBatchButton' | 'statusTone'> = operationsWebForOverviewSocket;
