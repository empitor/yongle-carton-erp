import { aiForImport as aiForImportSocket } from '../../ai/server/index.js';

/*
 * AI 接入窗口：识别导入用插座 aiForImport 只经这个文件，别的文件从这里取；只露真在用的成员。
 * 登记提示词（登记口子 aiForImport.prompts.register）由 ../schema/prompt-locations.ts 直接调，不经这里。
 * 检查 tests/checks/module-socket-windows.test.ts 守着（窗口登记在 module-socket-windows.ts 的 socketWindows）。
 */
export const aiForImport: Pick<typeof aiForImportSocket, 'ConnectionError' | 'pageGuard' | 'provider' | 'retryBadModelOutput'> =
  aiForImportSocket;
