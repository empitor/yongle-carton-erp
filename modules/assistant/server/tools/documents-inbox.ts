// 助手工具：唛头参考、收件箱（含从收件新建订单）、单据模板和单据预览、导出单据（documents.export）、导出进度和最近的导出。
import { MarkService } from '../../../sales/server/index.js';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { newOrderInput, reviewedSave } from './records-save.js';
import type { Actor } from '../../../core/server/index.js';
import { canEnterSuperMode } from '../../../core/server/index.js';
import { BusinessDocuments, listExports } from '../../../documents/server/index.js';
import { DocumentTemplateSettings } from '../../../documents/server/index.js';
import { inboxService, type ToolContext, planTool, readTool, workflowTool } from './context.js';
import { requireSignedIn } from '../../../core/server/index.js';
import { rehearse } from '../../../core/server/index.js';
import { dateSchema, quantityText } from '../../../core/shared/index.js';
import { documentExportSchema, documentKinds } from '../../../documents/shared/index.js';
import { inboxChannels, inboxStatuses } from '../../../inbox/shared/index.js';
import { MAX_SCHEDULE_ENTRIES } from '../../../operations/shared/index.js';
import { INBOX_TEXT_CHARS, exportArgs, mergedIds } from '../chat/workflow-args.js';
import { field } from '../chat/result-fields.js';
import { toolKit } from '../../../core/server/index.js';
const { paging, uuid, positive } = toolKit;
type ToolPlan = toolKit.ToolPlan;

const exportsSchema = z.strictObject({ ...paging });
/** 收件箱列表：一次默认几条、最多几条（文字只给前 INBOX_TEXT_CHARS 个字，和卡片上一样） */
const INBOX_LIST_DEFAULT = 20;
const INBOX_LIST_MAX = 50;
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
 * module 写订单：卡片按新建订单列全内容，绑定订单、客户、产品的版本（card-stamp.ts）
 */
const inboxOrderArgs = z.strictObject({
  module: z.literal('orders'),
  inboxId: positive,
  input: z.strictObject({ expectedVersion: positive, requestId: uuid, order }),
});
/** documents.export 的参数：助手合并导出时到货安排按行号写（order_batch.draft 里的 row），服务端换成行键 */
const exportSchema = z
  .strictObject({
    ...documentExportSchema.shape,
    schedule: z
      .array(z.strictObject({ row: positive, quantity: quantityText, dueDate: dateSchema.nullable() }))
      .max(MAX_SCHEDULE_ENTRIES)
      .optional(),
  })
  .refine((v) => !v.markOrdered || v.kind === 'purchase', '只有采购订货单可以标记已订货')
  .refine((v) => !v.markShipped || v.kind === 'delivery', '只有送货单可以导出出库');
/** documents.export 校验过的参数 */
export type ExportToolArgs = z.output<typeof exportSchema>;
/** 等浏览器把导出的文件下载完、交回执：最多等这么多次，每次隔这么久 */
const DELIVERY_POLLS = 60;
const DELIVERY_POLL_MS = 100;

/**
 * 导出订货单、送货单。不带“交付后标记出库/已订货”的直接导出（run）：只生成文件给浏览器下载、等它交回执，单据状态不变；
 * 带的出确认卡片（card，哪次出由 chat/workflow-cards.ts 定），人点确认后（confirmed）只生成文件，下载完成后单据状态才改。
 */
const documentsExport = workflowTool(
  {
    name: 'documents.export',
    description:
      '导出订货单或送货单：要出文件时用，先查最新 version。采购传 markOrdered=true，交付后标为已订货，不要另改采购单状态；送货单传 markShipped=true，交付后出库扣库存。同一供应商几张采购单合一份：先 order_batch.draft，再传 purchases，schedule 的 row 用 draft 行号，日期只写用户说的。重试沿用原 requestId。',
    schema: exportSchema,
  },
  {
    run: async (ctx, a) => {
      const { conversation } = ctx;
      const documents = new BusinessDocuments(ctx.store);
      // 导出服务的回执（单据导出模块给的样子，这里只取导出编号）
      const file: unknown = await documents.generate(exportArgs(ctx.store, a, conversation.check()), conversation.check());
      conversation.emit('effect', { type: 'download', file });
      const exportId = String(field(file, 'exportId'));
      for (let i = 0; i < DELIVERY_POLLS; i++) {
        const status: unknown = documents.status(exportId, conversation.check());
        if (field(status, 'completedAt')) return status;
        await new Promise((resolve) => setTimeout(resolve, DELIVERY_POLL_MS));
      }
      const last: unknown = documents.status(exportId, conversation.check());
      return last;
    },
    card: async (ctx, a) => {
      const check = ctx.conversation.check;
      const delivery = a.kind === 'delivery';
      const ids = mergedIds(a);
      // 先按模板排一遍版（只看不落库）：排不下、单据不对的现在就把原因交给模型，不出一张确认了也办不成的卡片
      const template = a.templateId ? { templateId: a.templateId } : {};
      await new BusinessDocuments(ctx.store).previewFile(
        delivery
          ? { kind: 'delivery', id: a.id, shipping: true, ...template }
          : { kind: 'purchase', purchaseIds: ids, schedule: field(exportArgs(ctx.store, a, check()), 'schedule'), ...template },
        check(),
      );
      // 动的是哪张、每行多少：和业务类卡片同一份写法；出库的在回滚点里按文件交付后同一个出库函数试一遍，写明库存从多少变成多少
      const actor = check();
      const cards = delivery
        ? [ctx.tools.recordCard('delivery', a.id, actor, () => ctx.flow.shipDelivery(a.id, a.expectedVersion, actor))]
        : ids.map((id) => ctx.tools.recordCard('purchases', id, actor));
      const titles = cards.map((c) => c.title);
      return {
        label: (delivery ? '导出送货单并出库：' : '导出订货单并标记已订货：') + titles.join('、'),
        summary: [
          { label: delivery ? '送货单' : '采购单', value: titles.join('、') },
          { label: '文件下载完成后', value: delivery ? '送货单出库，扣成品库存' : '采购单标记为已订货（待到货）' },
          ...cards.flatMap((c) => c.lines.map((l) => (cards.length > 1 ? { label: c.title + ' ' + l.label, value: l.value } : l))),
          ...(a.schedule ?? []).map((s) => ({
            label: '到货安排 第 ' + s.row + ' 行',
            value: s.quantity + (s.dueDate ? '，' + s.dueDate : ''),
          })),
        ],
      };
    },
    // 生成文件交给浏览器下载；下载完成后浏览器按和人工一样的接口交回执，单据状态那时才改。存下来的参数按命令的结构读回
    confirmed: async (ctx, stored) => {
      const a = exportSchema.parse(stored);
      const check = ctx.conversation.check;
      // 导出服务的回执（单据导出模块给的样子，这里只取导出编号）
      const file: unknown = await new BusinessDocuments(ctx.store).generate(exportArgs(ctx.store, a, check()), check());
      return { file, exportId: field(file, 'exportId'), message: '文件已生成，等浏览器下载完成后单据状态才会改。' };
    },
  },
);

export const documentInboxTools = [
  readTool({ name: 'marks.list', description: '查产品下挂的参考唛头：要看产品有哪些唛头时用。', schema: z.strictObject({ productId: positive }) }, (ctx, v, who) => {
    requireSignedIn(who);
    return new MarkService(ctx.store).list(v.productId);
  }),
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
        return inboxService(ctx.store, ctx.services.accounts).setStatus(id, input, actor);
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
      build: (_ctx, tool, { id, expectedVersion, order: patch }): ToolPlan => ({
        tool,
        args: { module: 'orders', inboxId: id, input: { expectedVersion, requestId: randomUUID(), order: newOrderInput(patch) } },
        label: '从收件新建订单',
        highRisk: false,
        before: null,
        after: null,
        warnings: [],
      }),
      commit: (ctx, plan, actor) => {
        const { inboxId, input } = inboxOrderArgs.parse(plan.args);
        // 订单那一步和 records.propose_save 新建订单同一个保存；收件这边和页面“新建订单”同一个服务
        return inboxService(ctx.store, ctx.services.accounts).createOrder(inboxId, input, actor, {
          create: (body, who) => reviewedSave(ctx, { entity: 'orders', action: 'create', input: body }, who),
        });
      },
    },
  ),
  readTool(
    {
      name: 'documents.templates',
      description:
        '查单据模板：要知道采购订货单、送货单默认用哪个模板时用。返回模板 id、版本和格式；documents.export 的 templateId 从这里取。',
      schema: z.strictObject({}),
    },
    (ctx, _v, who) => {
      requireSignedIn(who);
      return new DocumentTemplateSettings(ctx.store).get();
    },
  ),
  readTool(
    {
      name: 'documents.preview',
      description:
        '看单据内容：要看采购订货单、送货单这类文件上写的是什么（按模板排好的完整内容）时用，kind 和 id 是采购单或送货单的；查到货进度用 order_batch.get。不改任何状态。',
      schema: z.strictObject({ kind: z.enum(documentKinds), id: positive, templateId: documentExportSchema.shape.templateId }),
    },
    (ctx, v, who) => {
      requireSignedIn(who);
      return new BusinessDocuments(ctx.store).form(v.kind, v.id, v.templateId).form;
    },
  ),
  readTool(
    {
      name: 'documents.status',
      description:
        '查导出进度：要知道一次导出的文件交付到哪一步、采购单订没订上时用（按 exportId）。ready 只是生成了，completed 才算交付，交付前不能说已订货。fileExpired=true（或下载返回 410）时用新 requestId 重新 documents.export；message 说订货单已作废时照原话告诉用户。',
      schema: z.strictObject({ exportId: uuid }),
    },
    (ctx, v, who) => new BusinessDocuments(ctx.store).status(v.exportId, requireSignedIn(who)),
  ),
  documentsExport,
  readTool(
    {
      name: 'exports.list',
      description: '查最近的单据导出：哪张单、格式、文件名、交付到哪一步、文件过期没有；没交付完的看 jobs.status。',
      schema: exportsSchema,
    },
    listRecentExports,
  ),
];

function listInbox(ctx: ToolContext, { id, limit, ...filters }: z.output<typeof inboxListSchema>, who: Actor | null | undefined) {
  requireSignedIn(who);
  // 传 id 读一条的全文（列表里的文字截到 200 字）
  if (id) return getInbox(ctx, id);
  const result = inboxService(ctx.store, ctx.services.accounts).list(filters, {
    page: 1,
    pageSize: limit ?? INBOX_LIST_DEFAULT,
  });
  return {
    ...result,
    rows: result.rows.map((r) => ({ ...r, text: String(r.text || '').slice(0, INBOX_TEXT_CHARS) })),
  };
}

function getInbox(ctx: ToolContext, id: number) {
  return inboxService(ctx.store, ctx.services.accounts).get(id);
}

/** 一条导出记录写成中文（jobs.status 也用） */
export function exportText(e: ReturnType<typeof listExports>['rows'][number]) {
  return {
    导出时间: e.createdAt,
    单据: (e.kind === 'purchase' ? '采购单 ' : '送货单 ') + e.id,
    格式: e.format === 'xlsx' ? 'Excel' : 'Word',
    文件名: e.filename,
    交付: e.completedAt ? '交付完成' : e.deliveredAt ? '已下载' : '已生成，还没下载',
    ...(e.fileExpired ? { 文件: '已过期，要用新的请求号重新导出' } : {}),
    导出编号: e.requestId,
  };
}

function listRecentExports(ctx: ToolContext, v: z.output<typeof exportsSchema>, who: Actor | null | undefined) {
  const actor = requireSignedIn(who);
  // 和导出状态接口同一条规矩：导出属于导出它的账号；超级管理员看全部
  const page = listExports(ctx.store, { actorId: canEnterSuperMode(actor) ? undefined : actor.id }, v);
  return { 共: page.total, 列表: page.rows.map(exportText), 还有更多: v.offset + page.rows.length < page.total };
}

function buildInboxStatus(ctx: ToolContext, tool: string, { id, ...input }: z.output<typeof inboxStatusSchema>, actor: Actor): ToolPlan {
  const inbox = inboxService(ctx.store, ctx.services.accounts);
  const after = rehearse(ctx.store.db, () =>
    inbox.setStatus(id, input, actor),
  );
  return { tool, args: { id, input }, label: '更新收件箱状态', highRisk: false, before: inbox.get(id), after, warnings: [] };
}
