import { salesForAdmin as salesForAdminSocket } from '../../sales/server/index.js';

/*
 * 客户产品订单窗口：数据管理用插座 salesForAdmin 只经这个文件，别的文件从这里取；只露真在用的成员。
 * 检查 tests/checks/module-socket-windows.test.ts 守着（窗口登记在 module-socket-windows.ts 的 socketWindows）。
 */
export const salesForAdmin: Pick<typeof salesForAdminSocket, 'recordAdapters'> = salesForAdminSocket;
