import { lifecycleForOverview as lifecycleForOverviewSocket } from '../../lifecycle/server/index.js';

/*
 * 删除归档窗口：业务总览用插座 lifecycleForOverview 只经这个文件，别的文件从这里取；只露真在用的成员。
 * 检查 tests/checks/module-socket-windows.test.ts 守着（窗口登记在 module-socket-windows.ts 的 socketWindows）。
 */
export const lifecycleForOverview: Pick<typeof lifecycleForOverviewSocket, 'businessRecords'> = lifecycleForOverviewSocket;
