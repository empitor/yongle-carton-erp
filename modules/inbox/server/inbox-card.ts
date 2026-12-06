// 只管：确认卡片上收件怎么写（插座 inboxForAssistant 的 cards）：读一条（和收件箱页面同一个服务）、标题（文件名、发件人或正文开头）、
// 改状态的卡片写改成什么、连带改了写状态前后（收件不在修改历史那套叫法里）。助手的卡片内核按 kind 找到它来写卡片。
import type { toolKit } from '../../core/server/index.js';
import { isRecord } from '../../core/shared/index.js';
import type { InboxStatus } from '../shared/index.js';
import { InboxService } from './service.js';
import type { InboxToolContext } from './sockets/inbox-for-assistant.js';

/** 收件的标题最多取正文前几个字 */
const TITLE_CHARS = 20;
/** 收件的状态叫法 */
const statusNames: Record<string, string> = { pending: '待处理', converted: '已处理', ignored: '已忽略' } satisfies Record<InboxStatus, string>;
const statusName = (status: unknown) =>
  (typeof status === 'string' && Object.hasOwn(statusNames, status) ? statusNames[status] : undefined) ?? String(status);
const at = (value: unknown, key: string): unknown => (isRecord(value) ? value[key] : undefined);

/** 收件：改状态（inbox.set_status）的卡片写改成什么，写清了改了什么；从收件新建订单时收件跟着标为已处理，连带写状态前后 */
export const inboxCard: toolKit.RecordCardKind<InboxToolContext> = {
  kind: 'inbox',
  read: (ctx, id) => new InboxService(ctx.store, ctx.services.inbox.records, ctx.services.accounts).get(id),
  title: (row) => '收件 ' + (row.fileName || row.senderName || String(row.text || '').slice(0, TITLE_CHARS) || row.id),
  detail: (_ctx, plan) =>
    plan.tool === 'inbox.set_status' ? [{ label: '改成', value: statusName(at(at(plan.args, 'input'), 'status')) }] : [],
  describesChanges: true,
  changes: (before, after) =>
    before.status === after.status ? [] : [{ label: '状态', value: statusName(before.status) + ' → ' + statusName(after.status) }],
};
