import { adminForAssistant as adminForAssistantSocket } from '../../admin/server/index.js';

/*
 * 数据管理窗口：助手用插座 adminForAssistant 只经这个文件，别的文件从这里取；只露真在用的成员。
 * 检查 tests/checks/module-socket-windows.test.ts 守着（窗口登记在 module-socket-windows.ts 的 socketWindows）。
 */
export const adminForAssistant: Pick<typeof adminForAssistantSocket,
  'newOrder' | 'recordLink' | 'recordModules' | 'tools' | 'withInventoryPolicy' | 'workspaceDeletes'
> = adminForAssistantSocket;
