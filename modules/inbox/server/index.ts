// 收件箱的表的初始化规则（modules/core/server/records/deletion-rules.ts）
import './deletion.js';
import './rehearsal-observation.js';
import { inboxCard } from './inbox-card.js';
import { inboxExcerpt, inboxTools } from './inbox-tools.js';
import { defaultBotSettingsPath } from '../schema/bots.js';
import { inboxBots, type BotManager } from './bots/manager.js';
import { BotSettings } from './bots/settings.js';
import { purgeOldInbox } from './retention.js';
import { inboxRouter } from './router.js';
import type { InboxForApp } from './sockets/inbox-for-app.js';
import type { InboxForAssistant } from './sockets/inbox-for-assistant.js';
import { InboxService } from './service.js';
export { InboxService } from './service.js';
/**
 * 给助手用的（插座 sockets/inbox-for-assistant.ts）：收件箱的四条工具（inbox.*）、卡片上的收件、收件文字截给卡片的那一段，
 * 识别导入的命令要读、要转的收件
 */
export const inboxForAssistant: InboxForAssistant = {
  tools: inboxTools,
  cards: [inboxCard],
  excerpt: inboxExcerpt,
  items: (store, { records, accounts }) => new InboxService(store, records, accounts),
};
/** 交给装配的（插座 sockets/inbox-for-app.ts）：收件箱的地址、机器人的设置库和连接、每日清理旧收件 */
export const inboxForApp: InboxForApp<{ botSettings: BotSettings; bots: BotManager }> = {
  router: inboxRouter,
  bots: {
    defaultSettingsPath: defaultBotSettingsPath,
    openSettings: (file) => new BotSettings(file),
    connect: (store, settings) => inboxBots(store, settings),
  },
  purgeOld: (store) => purgeOldInbox(store),
};
