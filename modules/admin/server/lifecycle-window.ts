import { lifecycleForAdmin as lifecycleForAdminSocket } from '../../lifecycle/server/index.js';

/*
 * 删除归档窗口：数据管理用插座 lifecycleForAdmin 只经这个文件，别的文件从这里取；只露真在用的成员。
 * 检查 tests/checks/module-socket-windows.test.ts 守着（窗口登记在 module-socket-windows.ts 的 socketWindows）。
 */
export const lifecycleForAdmin: Pick<typeof lifecycleForAdminSocket,
  | 'archivedOrConflict' | 'businessRecords' | 'changeLifecycle' | 'deletions'
> = lifecycleForAdminSocket;
