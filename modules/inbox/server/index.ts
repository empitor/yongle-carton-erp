// 收件箱的表的初始化规则（modules/core/server/records/deletion-rules.ts）
import './deletion.js';
import './rehearsal-observation.js';
import { inboxCard } from './inbox-card.js';
import { inboxExcerpt, inboxTools } from './inbox-tools.js';
import type { InboxForAssistant } from './sockets/inbox-for-assistant.js';
export { inboxRouter } from './router.js';
export { InboxService } from './service.js';
export { purgeOldInbox } from './retention.js';
export { inboxBots } from './bots/manager.js';
export type { BotManager } from './bots/manager.js';
export { BotSettings } from './bots/settings.js';
export { defaultBotSettingsPath } from '../schema/bots.js';
/** 给助手用的（插座 sockets/inbox-for-assistant.ts）：收件箱的四条工具（inbox.*）、卡片上的收件、收件文字截给卡片的那一段 */
export const inboxForAssistant: InboxForAssistant = { tools: inboxTools, cards: [inboxCard], excerpt: inboxExcerpt };
