import { flowForAdmin as flowForAdminSocket } from '../../flow/server/index.js';

/*
 * 单据流转窗口：数据管理用插座 flowForAdmin 只经这个文件，别的文件从这里取；只露真在用的成员。
 * 检查 tests/checks/module-socket-windows.test.ts 守着（窗口登记在 module-socket-windows.ts 的 socketWindows）。
 */
export const flowForAdmin: Pick<typeof flowForAdminSocket,
  | 'documentParties' | 'recordAdapters' | 'recordKinds' | 'recordNames'
> = flowForAdminSocket;
