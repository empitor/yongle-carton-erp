// 只管：交给助手的收件箱工具（插座 inboxForAssistant 的 tools）：查收件箱、改收件状态、从收件新建订单、把文字或会话附件放进收件箱。
// 都走页面用的 InboxService；它要的账号读法、导入记录读法和新建订单由助手拼目录时给（InboxToolNeeds，和页面的路由给的同一种东西）。
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Actor } from '../../core/server/index.js';
import { AppError, audit, rehearse, requireSignedIn, toolKit } from '../../core/server/index.js';
import { inboxChannels, inboxStatuses } from '../shared/index.js';
import { InboxService } from './service.js';
import type { InboxToolContext } from './sockets/inbox-for-assistant.js';

const { positive, uuid } = toolKit;
const { readTool, planTool, workflowTool } = toolKit.makers<InboxToolContext>();
type ToolPlan = toolKit.ToolPlan;

/** 收件箱条目的文字在收件箱列表里最多给几个字（转进 AI 导入的卡片也经 inboxExcerpt 用这一段） */
const INBOX_TEXT_CHARS = 200;
/** 收件文字给模型和卡片看的那一段：前 200 字 */
export const inboxExcerpt = (text: string | null | undefined) => String(text || '').slice(0, INBOX_TEXT_CHARS);
/** 收件箱列表：一次默认几条、最多几条 */
const INBOX_LIST_DEFAULT = 20;
const INBOX_LIST_MAX = 50;
/** 放进收件箱的一段文字最多几个字 */
const INBOX_TEXT_MAX = 20000;
const inboxListSchema = z.strictObject({
  id: positive.optional(),
  status: z.enum(inboxStatuses).optional(),
  channel: z.enum(inboxChannels).optional(),
  q: z.string().max(INBOX_TEXT_CHARS).optional(),
  limit: z.number().int().min(1).max(INBOX_LIST_MAX).optional(),
});
const inboxStatusSchema = z.strictObject({
  id: positive,
  status: z.enum(inboxStatuses),
  expectedVersion: positive,
});
/** 方案里存的参数（确认后执行时按同一份结构再取） */
const inboxStatusArgs = z.strictObject({ id: positive, input: inboxStatusSchema.omit({ id: true }) });
const order = z.record(z.string(), z.unknown());
const inboxOrderSchema = z.strictObject({ id: positive, expectedVersion: positive, order });
/**
 * 从收件新建订单的方案参数：哪条收件、交给 InboxService.createOrder 的正文（出卡片时定好请求号）。
 * module 写订单：助手的卡片按新建订单列全内容，绑定订单、客户、产品的版本
 */
const inboxOrderArgs = z.strictObject({
  module: z.literal('orders'),
  inboxId: positive,
  input: z.strictObject({ expectedVersion: positive, requestId: uuid, order }),
});
const inboxAddSchema = z.strictObject({
  text: z.string().trim().min(1).max(INBOX_TEXT_MAX).optional(),
  attachmentId: uuid.optional(),
});

/** 和页面的路由一样建：带上导入记录读法（转订单（AI）的收件也看得到建出的订单）和账号读法（处理人的编号换成名字） */
const inboxOf = (ctx: InboxToolContext) => new InboxService(ctx.store, ctx.services.inbox.records, ctx.services.accounts);

function listInbox(ctx: InboxToolContext, { id, limit, ...filters }: z.output<typeof inboxListSchema>, who: Actor | null | undefined) {
  requireSignedIn(who);
  // 传 id 读一条的全文（列表里的文字截到 200 字）
  if (id) return inboxOf(ctx).get(id);
  const result = inboxOf(ctx).list(filters, { page: 1, pageSize: limit ?? INBOX_LIST_DEFAULT });
  return {
    ...result,
    rows: result.rows.map((r) => ({ ...r, text: inboxExcerpt(r.text) })),
  };
}

function buildInboxStatus(ctx: InboxToolContext, tool: string, { id, ...input }: z.output<typeof inboxStatusSchema>, actor: Actor): ToolPlan {
  const inbox = inboxOf(ctx);
  const after = rehearse(ctx.store.db, () => inbox.setStatus(id, input, actor));
  return { tool, args: { id, input }, label: '更新收件箱状态', highRisk: false, before: inbox.get(id), after, warnings: [] };
}

/** 会话里的一份附件放进收件箱时的样子：图片按图片收，别的按文件收 */
function attached(conversation: toolKit.ToolConversation, attachmentId?: string) {
  const file = conversation.open(attachmentId);
  const mime = file.meta.mime || 'application/octet-stream';
  return {
    kind: mime.startsWith('image/') ? ('image' as const) : ('file' as const),
    file: { name: file.meta.name, mime, bytes: file.bytes },
  };
}

export const inboxTools = [
  readTool(
    {
      name: 'inbox.list',
      description:
        '查收件箱：要看外来的消息和文件（手动添加的，或企业微信、飞书、钉钉机器人收来的）时用。列表里文字只给前 200 字；传 id 读那一条的完整文字、发件人、文件名和状态（不含文件内容）。',
      schema: inboxListSchema,
    },
    listInbox,
  ),
  planTool(
    {
      name: 'inbox.set_status',
      risk: 'review',
      description: '改收件状态：要把收件标为已处理、已忽略或恢复待处理时用，不建业务单据。expectedVersion 用 inbox.list 读到的 version。',
      schema: inboxStatusSchema,
    },
    {
      build: buildInboxStatus,
      commit: (ctx, plan, actor) => {
        const { id, input } = inboxStatusArgs.parse(plan.args);
        return inboxOf(ctx).setStatus(id, input, actor);
      },
    },
  ),
  planTool(
    {
      name: 'inbox.create_order',
      risk: 'review',
      description:
        '从收件新建订单：收件里的文字或识别不了的文件要直接建成订单时用（能识别的文件用 order_import.from_inbox）。建好后收件标为已处理、记下单号。id、expectedVersion 用 inbox.list 读到的；order 写法同 records.propose_save 新建订单的 patch。',
      schema: inboxOrderSchema,
    },
    {
      build: (ctx, tool, { id, expectedVersion, order: patch }): ToolPlan => ({
        tool,
        args: { module: 'orders', inboxId: id, input: { expectedVersion, requestId: randomUUID(), order: ctx.services.inbox.orders.input(patch) } },
        label: '从收件新建订单',
        highRisk: false,
        before: null,
        after: null,
        warnings: [],
      }),
      commit: (ctx, plan, actor) => {
        const { inboxId, input } = inboxOrderArgs.parse(plan.args);
        // 订单那一步用使用方给的新建订单；收件这边和页面“新建订单”同一个服务
        return inboxOf(ctx).createOrder(inboxId, input, actor, ctx.services.inbox.orders);
      },
    },
  ),
  // 收件箱全员共用：放进去的东西别人也看得到
  workflowTool(
    {
      name: 'inbox.add',
      description: '放进收件箱：要把一段文字或会话附件放进收件箱时用，不建业务单据；text 和 attachmentId 给一个。',
      schema: inboxAddSchema,
    },
    {
      card: (ctx, { text, attachmentId }) => {
        if (text) return { label: '放进收件箱：一段文字', summary: [{ label: '文字', value: text }], args: { text } };
        const file = ctx.conversation.open(attachmentId);
        return {
          label: '放进收件箱：' + file.meta.name,
          summary: [{ label: '文件', value: file.meta.name }],
          args: { attachmentId: file.meta.id },
        };
      },
      // 人点确认后按卡片存下来的参数执行
      confirmed: (ctx, stored) => {
        const { conversation } = ctx;
        const actor = conversation.check();
        const v = inboxAddSchema.parse(stored);
        if (!!v.text === !!v.attachmentId && !(conversation.files.length === 1 && !v.text))
          throw new AppError('text 和 attachmentId 给一个。');
        const inbox = inboxOf(ctx);
        const base = { channel: 'manual' as const, externalId: randomUUID(), receivedAt: new Date().toISOString() };
        const item = v.text ? inbox.ingest({ ...base, kind: 'text', text: v.text }) : inbox.ingest({ ...base, ...attached(conversation, v.attachmentId) });
        audit(ctx.store, actor, { action: 'inbox-add', entity: 'inbox_item', id: item.id, document: {} });
        return { id: item.id, status: item.status, version: item.version, message: '已放进收件箱。' };
      },
    },
  ),
];
