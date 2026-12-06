// 只管：交给助手的单据导出工具（插座 documentsForAssistant）：单据模板、单据预览、导出进度、导出订货单和送货单（documents.export）、
// 最近的导出，以及写成中文的导出记录（jobs.status 也用）。都走页面用的 BusinessDocuments、DocumentTemplateSettings 和导出记录。
import { z } from 'zod';
import type { Actor, Store } from '../../core/server/index.js';
import { AppError, canEnterSuperMode, requireSignedIn, toolKit } from '../../core/server/index.js';
import { dateSchema, quantityText } from '../../core/shared/index.js';
import { MAX_SCHEDULE_ENTRIES } from '../../operations/shared/index.js';
import { documentExportSchema, documentKinds, type DocumentExport } from '../shared/index.js';
import { mergedOrderRows, shipDeliveryNow } from './export-delivery.js';
import { listExports } from './export-records.js';
import { BusinessDocuments } from './service.js';
import { DocumentTemplateSettings } from './settings.js';
import type { DocumentsEvents, DocumentsForAssistant } from './sockets/documents-for-assistant.js';

const { paging, uuid, positive } = toolKit;
const { readTool, workflowTool } = toolKit.makers<toolKit.ToolContext, toolKit.InConversation<toolKit.ToolContext, DocumentsEvents>>();

const exportsSchema = z.strictObject({ ...paging });
/** documents.export 的参数：助手合并导出时到货安排按行号写（order_batch.draft 里的 row），这里换成行键 */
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
type ExportToolArgs = z.output<typeof exportSchema>;
/** 等浏览器把导出的文件下载完、交回执：最多等这么多次，每次隔这么久 */
const DELIVERY_POLLS = 60;
const DELIVERY_POLL_MS = 100;

/** 合在一份订货单里的几张采购单；没合就是 id 那一张 */
const mergedIds = (a: ExportToolArgs) => (a.purchases?.length ? a.purchases.map((p) => p.id) : [a.id]);

/** 合并导出订货单时，助手的到货安排按行号写；换成订货单里的行键再交给和人工同一个导出服务 */
function exportArgs(store: Store, args: ExportToolArgs, actor: Actor) {
  const schedule = args.schedule;
  if (!schedule?.length) return args;
  const rows = mergedOrderRows(store, mergedIds(args), actor);
  return {
    ...args,
    schedule: schedule.map((s) => {
      const row = rows[s.row - 1];
      if (!row) throw new AppError('订货单没有第 ' + s.row + ' 行，请先用 order_batch.draft 看合并后的行。');
      return { rowKey: row.key, quantity: s.quantity, dueDate: s.dueDate };
    }),
  };
}

/** 一条导出记录写成中文 */
function exportText(e: DocumentExport) {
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

/** 最近的导出写成中文：和导出状态接口同一条规矩，导出属于导出它的账号；超级管理员看全部 */
export const recentExports: DocumentsForAssistant['exports'] = (store, actor, { pending, limit, offset }) => {
  const page = listExports(store, { pending, actorId: canEnterSuperMode(actor) ? undefined : actor.id }, { limit, offset });
  return { total: page.total, rows: page.rows.map(exportText) };
};

/**
 * 导出订货单、送货单。不带“交付后标记出库/已订货”的直接导出（run）：只生成文件给浏览器下载、等它交回执，单据状态不变；
 * 带的出确认卡片（card，哪次出由助手的名单定），人点确认后（confirmed）只生成文件，下载完成后单据状态才改。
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
      const file = await documents.generate(exportArgs(ctx.store, a, conversation.check()), conversation.check());
      conversation.emit('effect', { type: 'download', file });
      const exportId = file.exportId;
      for (let i = 0; i < DELIVERY_POLLS; i++) {
        const status = documents.status(exportId, conversation.check());
        if (status.completedAt) return status;
        await new Promise((resolve) => setTimeout(resolve, DELIVERY_POLL_MS));
      }
      return documents.status(exportId, conversation.check());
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
          : { kind: 'purchase', purchaseIds: ids, schedule: exportArgs(ctx.store, a, check()).schedule, ...template },
        check(),
      );
      // 动的是哪张、每行多少：和业务类卡片同一份写法；出库的在回滚点里按文件交付后同一个出库试一遍，写明库存从多少变成多少
      const actor = check();
      const cards = delivery
        ? [ctx.tools.recordCard('delivery', a.id, actor, () => shipDeliveryNow(ctx.store, a.id, a.expectedVersion, actor))]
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
      const file = await new BusinessDocuments(ctx.store).generate(exportArgs(ctx.store, a, check()), check());
      return { file, exportId: file.exportId, message: '文件已生成，等浏览器下载完成后单据状态才会改。' };
    },
  },
);

export const documentTools = [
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
    (ctx, v, who) => {
      const page = recentExports(ctx.store, requireSignedIn(who), v);
      return { 共: page.total, 列表: page.rows, 还有更多: v.offset + page.rows.length < page.total };
    },
  ),
];
