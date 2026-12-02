// 收件箱的表的初始化规则（modules/core/server/records/deletion-rules.ts）
import './deletion.js';
import './rehearsal-observation.js';
export { inboxRouter } from './router.js';
export { InboxService } from './service.js';
export { purgeOldInbox } from './retention.js';
export { inboxBots } from './bots/manager.js';
export type { BotManager } from './bots/manager.js';
export { BotSettings } from './bots/settings.js';
export { defaultBotSettingsPath } from '../schema/bots.js';
