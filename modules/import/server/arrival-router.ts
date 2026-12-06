import { Router, type Request } from 'express';
import { flowServerForImport } from '../../flow/server/index.js';
import { AppError, requirePermission, route, type Actor } from '../../core/server/index.js';
import { arrivalLinkSchema, type ImportsApi } from '../shared/index.js';
import { arrivalRecognizeSchema } from '../shared/workspace-inputs.js';
import type { ImportManager } from './manager.js';
import type { ReceiptAi } from './receipt-ai.js';
import type { Operator } from './workspace-admin-router.js';
import { prepareArrivalRecognition } from './arrival-recognition.js';
import { aiFailureMessage, replyAi } from './ai-stream.js';

/**
 * AI 导入里到货单类型的两条地址（/api/ai/imports/:id/arrival/…）：识别送货单、把识别结果关联到登记好的到货单。
 * 识别结果不入库；登记到货、确认入库走单据流转。识别边收边推进度（replyAi），按事件流注册（on.stream，
 * 不带 stream 时回 JSON；前端经 call({ aiToken, events }) 读事件流）。
 */
export function arrivalRouter(manager: ImportManager, operator: Operator, receiptAi: ReceiptAi) {
  const router = Router(),
    on = route<ImportsApi>(router, '/ai/imports');
  const actor = (req: Request): Actor => requirePermission(operator(req), 'business:edit');
  on('POST /ai/imports/:id/arrival/link', ({ param, body, req }) => {
    actor(req);
    const workspace = manager.get(param('id'));
    const input = arrivalLinkSchema.parse(body);
    const document = input.docId ? flowServerForImport.document(receiptAi.store, input.docId) : null;
    if (document && document.kind !== 'arrival') throw new AppError('只能关联待入库的采购到货单。', 422);
    const sourceId = input.sourceId || document?.sourceId;
    if (document && (!sourceId || document.sourceId !== sourceId)) throw new AppError('到货单与送货单原件不一致。', 409);
    if (sourceId && receiptAi.source(sourceId).hash !== workspace.fileHash)
      throw new AppError('不能关联其他文件的到货记录。', 409);
    return manager.linkArrival(workspace.id, { ...input, ...(sourceId ? { sourceId } : {}) });
  });
  on.stream('POST /ai/imports/:id/arrival/recognize', async ({ param, body, req, res }) => {
    const who = actor(req),
      id = param('id');
    const input = arrivalRecognizeSchema.parse(body);
    const { workspace, source } = await prepareArrivalRecognition(manager, receiptAi, id, who);
    const startedAt = Date.now();
    const diagnose = (error: unknown) =>
      manager.recordFailure(error, workspace, { operation: 'analyze', stream: input.stream, stage: 'supplier-arrival', startedAt, actor: who });
    await replyAi(req, res, {
      stream: input.stream,
      abort: () => receiptAi.abort(source.id),
      run: async (progress) =>
        source.result && !input.force ? source : receiptAi.analyze(source.id, { force: input.force }, who, progress),
      onError: diagnose,
      failure: (error) => ({
        message: aiFailureMessage(error, '到货识别格式不正确，未保存识别结果。', '到货识别失败，请查看错误档案。'),
        failureId: diagnose(error),
      }),
    });
  });
  return router;
}
