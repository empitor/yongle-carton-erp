import { aiForAssistant as aiForAssistantSocket } from '../../ai/server/index.js';

/*
 * AI 接入窗口：助手用插座 aiForAssistant 只经这个文件，别的文件从这里取；只露真在用的成员。
 * 登记提示词（登记口子 aiForAssistant.prompts.register）由 ../schema/prompt-locations.ts 直接调，不经这里。
 * 检查 tests/checks/module-socket-windows.test.ts 守着（窗口登记在 module-socket-windows.ts 的 socketWindows）。
 */
export const aiForAssistant: Pick<typeof aiForAssistantSocket, 'ConnectionError'> & {
  limits: Pick<(typeof aiForAssistantSocket)['limits'], 'searchQueryChars' | 'ttsBillingChars'>;
} = aiForAssistantSocket;
