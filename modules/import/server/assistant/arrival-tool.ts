// 只管：到货识别（arrival.recognize）交给助手的命令：会话附件或点名的识别工作区按供应商送货单识别，存为到货识别结果，不入库。
// 哪次出卡片由助手的名单定（点名工作区的出卡片，见助手的 chat/workflow-cards.ts）。
import { z } from 'zod';
import { toolKit } from '../../../core/server/index.js';
import { pageHref } from '../../../core/shared/index.js';
import { prepareArrivalRecognition } from '../arrival-recognition.js';
import type { ImportWorkspaces } from '../sockets/import-for-assistant.js';
import { workflowTool, type ImportWorkflowContext } from './context.js';
const { uuid } = toolKit;

// 参数结构：定义里给模型、注册表先按它校验；执行时拿到的是校验过的、或确认卡片存下来的参数，按同一份结构再读一次
const recognizeSchema = z.strictObject({
  attachmentId: uuid.optional(),
  workspaceId: uuid.optional(),
  force: z.boolean().default(false),
});

/** 会话里的附件存成到货识别的工作区，返回工作区编号 */
async function uploadArrival(manager: ImportWorkspaces, ctx: toolKit.ToolConversation, attachmentId?: string) {
  const original = ctx.open(attachmentId);
  return (await manager.upload(original.bytes, original.meta.name, true, 'arrival')).workspace.id;
}
/** arrival.recognize：raw 是校验过的、或确认卡片存下来的参数 */
async function recognizeArrival(raw: unknown, tool: ImportWorkflowContext) {
  const ctx = tool.conversation;
  const manager = tool.services.imports;
  const receiptAi = tool.services.receiptAi;
  const actor = ctx.check();
  const v = recognizeSchema.parse(raw);
  const workspaceId = v.workspaceId || (await uploadArrival(manager, ctx, v.attachmentId));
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

// 传附件的只是新识别一份，直接执行；点名已有识别工作区的会改那份工作区的类型和识别结果，出卡片
export const arrivalTool = workflowTool(
  {
    name: 'arrival.recognize',
    description:
      '识别供应商送货单：附件或工作区里的送货单要识别时用，存为到货识别结果，不入库。登记到货要先找到订货单（order_batch.list）、用户说了验收结果再用 order_batch.receive；不挂采购单的货用 records.propose_save 存到货单。',
    schema: recognizeSchema,
  },
  {
    run: (ctx, a) => recognizeArrival(a, ctx),
    card: (ctx, a) => {
      if (!a.workspaceId) throw new Error('只有点名识别工作区的才出卡片（见助手的 chat/workflow-cards.ts 的 when）。');
      const w = ctx.services.imports.get(a.workspaceId);
      return {
        label: '把识别工作区当到货单识别：' + w.fileName,
        summary: [
          { label: '文件', value: w.fileName },
          { label: '改动', value: '类型改成到货单，按到货单' + (a.force ? '重新' : '') + '识别（要花模型费用）' },
        ],
      };
    },
    confirmed: (ctx, stored) => recognizeArrival(stored, ctx),
  },
);
