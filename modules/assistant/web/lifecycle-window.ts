import { lifecycleParts as lifecyclePartsSocket } from '../../lifecycle/web/index.js';

/*
 * 删除归档前端窗口：助手前端用插座 lifecycleParts 只经这个文件，别的文件从这里取；只露真在用的成员。
 * 检查 tests/checks/module-socket-windows.test.ts 守着（窗口登记在 module-socket-windows.ts 的 socketWindows）。
 */
export const lifecycleParts: Pick<typeof lifecyclePartsSocket, 'DeletionImpact'> = lifecyclePartsSocket;
