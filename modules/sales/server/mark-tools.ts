// 只管：交给助手的唛头工具（插座 salesForAssistant 的 tools）：查产品下挂的唛头、把会话附件挂到产品下、从产品上移除一份。
// 挂和移除出确认卡片（哪次出由助手的名单定），人点确认后按卡片存下来的参数、同一份结构再读一次后执行；都走页面用的 MarkService。
import { z } from 'zod';
import type { Store } from '../../core/server/index.js';
import { AppError, requireSignedIn, toolKit } from '../../core/server/index.js';
import { MarkService } from './product-marks.js';
import { sales } from './records.js';

const { positive, uuid } = toolKit;
const { readTool, workflowTool } = toolKit.makers<toolKit.ToolContext>();

/** 唛头标题最多几个字 */
const MARK_TITLE_MAX = 200;
const markAddSchema = z.strictObject({
  productId: positive,
  attachmentId: uuid.optional(),
  title: z.string().trim().max(MARK_TITLE_MAX).optional(),
});
const markRemoveSchema = z.strictObject({ id: positive, expectedVersion: positive });

/** 卡片上写的产品名：查不到写编号 */
const productName = (store: Store, id: number) => sales(store).products(true, [id])[0]?.name ?? '编号 ' + id;

export const markTools = [
  readTool({ name: 'marks.list', description: '查产品下挂的参考唛头：要看产品有哪些唛头时用。', schema: z.strictObject({ productId: positive }) }, (ctx, v, who) => {
    requireSignedIn(who);
    return new MarkService(ctx.store).list(v.productId);
  }),
  workflowTool(
    {
      name: 'marks.add',
      description: '挂唛头：要把会话附件里的唛头文件挂到产品下时用，不识别；用户没说清是哪个产品先问。',
      schema: markAddSchema,
    },
    {
      card: (ctx, a) => {
        const file = ctx.conversation.open(a.attachmentId);
        return {
          label: '给产品挂唛头：' + productName(ctx.store, a.productId),
          summary: [
            { label: '产品', value: productName(ctx.store, a.productId) },
            { label: '文件', value: file.meta.name },
            ...(a.title ? [{ label: '标题', value: a.title }] : []),
          ],
          // 没说是哪份附件时，这里定下来，确认时就挂这一份
          args: { ...a, attachmentId: file.meta.id },
        };
      },
      confirmed: (ctx, stored) => {
        const actor = ctx.conversation.check();
        const v = markAddSchema.parse(stored);
        const file = ctx.conversation.open(v.attachmentId);
        const mime = file.meta.mime || 'application/octet-stream';
        if (!/^(?:application\/pdf|image\/(?:png|jpeg|webp))$/.test(mime))
          throw new AppError('唛头只支持 PDF 和 PNG、JPG、WEBP 图片。', 415);
        const mark = new MarkService(ctx.store).add(
          { productId: v.productId, bytes: file.bytes, name: file.meta.name, mime, title: v.title || '', sourceKind: 'assistant' },
          actor,
        );
        return { id: mark.id, productId: v.productId, fileName: file.meta.name, verified: true, message: '原文件已挂到产品下。' };
      },
    },
  ),
  workflowTool(
    {
      name: 'marks.remove',
      description: '从产品上移除一份唛头：要拿掉产品上的唛头时用，不影响产品和订单；先 marks.list 拿 id 和 version。',
      schema: markRemoveSchema,
    },
    {
      card: (ctx, a) => {
        const mark = new MarkService(ctx.store).get(a.id);
        return {
          label: '移除唛头：' + mark.fileName,
          summary: [
            { label: '产品', value: productName(ctx.store, mark.productId) },
            { label: '唛头文件', value: mark.fileName },
          ],
          warnings: ['只从产品上拿掉这份唛头，产品和订单不变。'],
        };
      },
      confirmed: (ctx, stored) => {
        const actor = ctx.conversation.check();
        const v = markRemoveSchema.parse(stored);
        const marks = new MarkService(ctx.store);
        const before = marks.get(v.id);
        marks.remove(v.id, { expectedVersion: v.expectedVersion }, actor);
        return {
          id: v.id,
          productId: before.productId,
          fileName: before.fileName,
          verified: true,
          message: '已从产品上移除这份唛头，产品和订单没有变化。',
        };
      },
    },
  ),
];
