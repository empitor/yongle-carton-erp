import { flowWebForOverview as flowWebForOverviewSocket } from '../../flow/web/index.js';

/*
 * 单据流转前端窗口：业务总览前端用插座 flowWebForOverview 只经这个文件，别的文件从这里取；只露真在用的成员。
 * 检查 tests/checks/module-socket-windows.test.ts 守着（窗口登记在 module-socket-windows.ts 的 socketWindows）。
 */
export const flowWebForOverview: Pick<typeof flowWebForOverviewSocket, 'readFlow' | 'statusTone'>
  = flowWebForOverviewSocket;
