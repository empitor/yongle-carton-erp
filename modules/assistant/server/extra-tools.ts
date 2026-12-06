import { MarkService } from '../../sales/server/index.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Store } from '../../core/server/index.js';
import type { Actor } from '../../core/server/index.js';
import type { ImportManager } from '../../import/server/index.js';
import type { ReceiptAi } from '../../import/server/index.js';
import type { WorkflowContext } from './order-import-state.js';
import { AppError, audit } from '../../core/server/index.js';
import { pageHref } from '../../core/shared/index.js';
import type { InboxService } from '../../inbox/server/index.js';
import { prepareArrivalRecognition } from '../../import/server/index.js';
import { resetPreview, systemCheck, systemStatus, systemTools, type BackupSettings } from './tools/system.js';
import { inboxService, type ToolServices, workflowTool } from './tools/context.js';
import { productName } from './tools/card-targets.js';
import { toolKit } from '../../core/server/index.js';
const { positive, uuid } = toolKit;

/** 唛头标题最多几个字 */
const MARK_TITLE_MAX = 200;
/** 放进收件箱的一段文字最多几个字 */
const INBOX_TEXT_MAX = 20000;

// 参数结构：定义里给模型、注册表先按它校验；执行时（AssistantExtraTools 下面几个方法）拿到的是校验过的、或确认卡片存下来的参数，按同一份结构再读一次
const markAddSchema = z.strictObject({
  productId: positive,
  attachmentId: uuid.optional(),
  title: z.string().trim().max(MARK_TITLE_MAX).optional(),
});
const markRemoveSchema = z.strictObject({ id: positive, expectedVersion: positive });
const inboxAddSchema = z.strictObject({
  text: z.string().trim().min(1).max(INBOX_TEXT_MAX).optional(),
  attachmentId: uuid.optional(),
});
const recognizeSchema = z.strictObject({
  attachmentId: uuid.optional(),
  workspaceId: uuid.optional(),
  force: z.boolean().default(false),
});
// 这几条都出确认卡片（arrival.recognize 只在点名工作区时，见 chat/workflow-cards.ts）；人点确认后按卡片存下来的参数执行
export const extraToolDefinitions = [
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
      confirmed: (ctx, stored) => ctx.own.extras.addMark(stored, ctx.conversation),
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
        const mark = ctx.own.extras.marks.get(a.id);
        return {
          label: '移除唛头：' + mark.fileName,
          summary: [
            { label: '产品', value: productName(ctx.store, mark.productId) },
            { label: '唛头文件', value: mark.fileName },
          ],
          warnings: ['只从产品上拿掉这份唛头，产品和订单不变。'],
        };
      },
      confirmed: (ctx, stored) => ctx.own.extras.removeMark(stored, ctx.conversation),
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
      confirmed: (ctx, stored) => ctx.own.extras.addToInbox(stored, ctx.conversation),
    },
  ),
  // 传附件的只是新识别一份，直接执行；点名已有识别工作区的会改那份工作区的类型和识别结果，出卡片
  workflowTool(
    {
      name: 'arrival.recognize',
      description:
        '识别供应商送货单：附件或工作区里的送货单要识别时用，存为到货识别结果，不入库。登记到货要先找到订货单（order_batch.list）、用户说了验收结果再用 order_batch.receive；不挂采购单的货用 records.propose_save 存到货单。',
      schema: recognizeSchema,
    },
    {
      run: (ctx, a) => ctx.own.extras.recognizeArrival(a, ctx.conversation),
      card: (ctx, a) => {
        if (!a.workspaceId) throw new Error('只有点名识别工作区的才出卡片（见 chat/workflow-cards.ts 的 when）。');
        const w = ctx.services.imports.get(a.workspaceId);
        return {
          label: '把识别工作区当到货单识别：' + w.fileName,
          summary: [
            { label: '文件', value: w.fileName },
            { label: '改动', value: '类型改成到货单，按到货单' + (a.force ? '重新' : '') + '识别（要花模型费用）' },
          ],
        };
      },
      confirmed: (ctx, stored) => ctx.own.extras.recognizeArrival(stored, ctx.conversation),
    },
  ),
];
const names = new Set([...systemTools, ...extraToolDefinitions].map((t) => t.name));

/** 系统维护、唛头、收件箱和到货识别的助手工具。都复用页面用的原服务，权限和审计不另开一套。 */
export class AssistantExtraTools {
  readonly store: Store;
  readonly marks: MarkService;
  readonly receiptAi: ReceiptAi;
  readonly imports: ImportManager;
  readonly backup: BackupSettings;
  /** 账号的读法：收件的处理人编号换成名字（建助手时给的 accounts） */
  readonly accounts: ToolServices['accounts'];
  /** 正在备份（tools/system.ts 的 systemBackup 改写），所以不是 private。 */
  backingUp = false;
  /** 唛头服务自己建（只用业务库）；别的都是建助手时给的 */
  constructor(deps: {
    store: Store;
    receiptAi: ReceiptAi;
    imports: ImportManager;
    backup: BackupSettings;
    accounts: ToolServices['accounts'];
  }) {
    this.store = deps.store;
    this.receiptAi = deps.receiptAi;
    this.imports = deps.imports;
    this.backup = deps.backup;
    this.accounts = deps.accounts;
    this.marks = new MarkService(deps.store);
  }
  handles(name: string) {
    return names.has(name);
  }
  /** 只读工具 */
  read(name: string, raw: unknown, actor: Actor) {
    if (name === 'system.status') return systemStatus(this);
    if (name === 'system.check') return systemCheck(this);
    if (name === 'management.reset_preview') return resetPreview(this, raw, actor);
    throw new AppError('工具不是只读工具：' + name, 400);
  }
  /** inbox.add：raw 是校验过的、或确认卡片存下来的参数 */
  addToInbox(raw: unknown, ctx: WorkflowContext) {
    const actor = ctx.check();
    const v = inboxAddSchema.parse(raw);
    if (!!v.text === !!v.attachmentId && !(ctx.files.length === 1 && !v.text))
      throw new AppError('text 和 attachmentId 给一个。');
    const inbox = inboxService(this.store, this.accounts);
    const base = { channel: 'manual' as const, externalId: randomUUID(), receivedAt: new Date().toISOString() };
    const item = v.text ? inbox.ingest({ ...base, kind: 'text', text: v.text }) : this.inboxFile(inbox, base, ctx, v.attachmentId);
    audit(this.store, actor, { action: 'inbox-add', entity: 'inbox_item', id: item.id, document: {} });
    return { id: item.id, status: item.status, version: item.version, message: '已放进收件箱。' };
  }
  /** 会话里的一份附件放进收件箱：图片按图片收，别的按文件收 */
  private inboxFile(inbox: InboxService, base: { channel: 'manual'; externalId: string; receivedAt: string }, ctx: WorkflowContext, attachmentId?: string) {
    const file = ctx.open(attachmentId);
    const mime = file.meta.mime || 'application/octet-stream';
    return inbox.ingest({
      ...base,
      kind: mime.startsWith('image/') ? 'image' : 'file',
      file: { name: file.meta.name, mime, bytes: file.bytes },
    });
  }
  /** arrival.recognize：raw 是校验过的、或确认卡片存下来的参数 */
  async recognizeArrival(raw: unknown, ctx: WorkflowContext) {
    const manager = this.imports;
    const receiptAi = this.receiptAi;
    const actor = ctx.check();
    const v = recognizeSchema.parse(raw);
    const workspaceId = v.workspaceId || (await this.uploadArrival(manager, ctx, v.attachmentId));
    const before = manager.get(workspaceId);
    // 已有工作区换类型走 setMode：到货单已确认或取消的会被拒绝。
    if (before.mode !== 'arrival')
      manager.setMode(workspaceId, { expectedRevision: before.revision, mode: 'arrival' });
    const startedAt = Date.now();
    const workspace = manager.get(workspaceId);
    const { source } = await prepareArrivalRecognition(manager, receiptAi, workspaceId, actor);
    const stop = () => receiptAi.abort(source.id);
    ctx.signal.addEventListener('abort', stop);
    try {
      ctx.consumeModel?.();
      const result =
        source.result && !v.force
          ? source
          : await receiptAi.analyze(
              source.id,
              { force: v.force },
              ctx.check(),
            );
      return {
        workspaceId,
        fileName: workspace.fileName,
        recognized: result.result,
        url: pageHref('ai-import', { workspace: workspaceId }),
        message: '到货单识别完成，还没有入库。',
        next: '查到对应采购单，把识别内容告诉用户；用户说了验收结果再登记。',
      };
    } catch (error) {
      manager.recordFailure(error, workspace, {
        operation: 'analyze',
        stream: false,
        stage: 'supplier-arrival',
        startedAt,
        actor,
      });
      throw error;
    } finally {
      ctx.signal.removeEventListener('abort', stop);
    }
  }
  /** 会话里的附件存成到货识别的工作区，返回工作区编号 */
  private async uploadArrival(manager: ImportManager, ctx: WorkflowContext, attachmentId?: string) {
    const original = ctx.open(attachmentId);
    return (await manager.upload(original.bytes, original.meta.name, true, 'arrival')).workspace.id;
  }
  /** marks.add：raw 是确认卡片存下来的参数 */
  addMark(raw: unknown, ctx: WorkflowContext) {
    const actor = ctx.check();
    const v = markAddSchema.parse(raw);
    const file = ctx.open(v.attachmentId);
    const mime = file.meta.mime || 'application/octet-stream';
    if (!/^(?:application\/pdf|image\/(?:png|jpeg|webp))$/.test(mime))
      throw new AppError('唛头只支持 PDF 和 PNG、JPG、WEBP 图片。', 415);
    const mark = this.marks.add(
      {
        productId: v.productId,
        bytes: file.bytes,
        name: file.meta.name,
        mime,
        title: v.title || '',
        sourceKind: 'assistant',
      },
      actor,
    );
    return { id: mark.id, productId: v.productId, fileName: file.meta.name, verified: true, message: '原文件已挂到产品下。' };
  }
  /** marks.remove：raw 是确认卡片存下来的参数 */
  removeMark(raw: unknown, ctx: WorkflowContext) {
    const actor = ctx.check();
    const v = markRemoveSchema.parse(raw);
    const before = this.marks.get(v.id);
    this.marks.remove(v.id, { expectedVersion: v.expectedVersion }, actor);
    return {
      id: v.id,
      productId: before.productId,
      fileName: before.fileName,
      verified: true,
      message: '已从产品上移除这份唛头，产品和订单没有变化。',
    };
  }

}
