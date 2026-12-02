// 对外接口：别的模块只能从这里引用这个模块
import './page-routes.js';
export { INBOX_MAX_FILE, INBOX_MAX_FILE_TEXT, botChannels, botCredentialLabels, botSettingsSchema, botStateLabels, convertedKinds, inboxChannelLabels, inboxChannels, inboxConvertSchema, inboxFilterSchema, inboxKinds, inboxStatusSchema, inboxStatuses, inboxTextSchema } from './inbox.js';
export type { InboxApi, InboxChannelOption, InboxList } from './inbox-api.js';
export type { BotChannel, BotState, BotStatus, BotView, ConvertedKind, InboxChannel, InboxIncoming, InboxItem, InboxKind, InboxStatus } from './inbox.js';
