import { operationsForAdmin as operationsForAdminSocket } from '../../operations/server/index.js';

/*
 * 采购库存窗口：数据管理用插座 operationsForAdmin 只经这个文件，别的文件从这里取；只露真在用的成员。
 * 检查 tests/checks/module-socket-windows.test.ts 守着（窗口登记在 module-socket-windows.ts 的 socketWindows）。
 */
export const operationsForAdmin: Pick<typeof operationsForAdminSocket, 'recordAdapters' | 'sumMoney'> = operationsForAdminSocket;
