import type { Actor } from '../../core/server/index.js';
import type { ArrivalRecognition, ImportWorkspaces } from './sockets/import-for-assistant.js';
import { flowForImport } from '../../flow/server/index.js';
import { AppError } from '../../core/server/index.js';

/** 到货识别前的检查和原件准备。页面和助手走同一套（参数按助手拿到的窄形状写），只有已确认的到货单不能再识别覆盖。 */
export async function prepareArrivalRecognition(
  manager: Pick<ImportWorkspaces, 'get' | 'original' | 'linkArrival'>,
  receiptAi: Pick<ArrivalRecognition, 'store' | 'settings' | 'upload'>,
  id: string,
  actor: Actor,
) {
  const workspace = manager.get(id);
  if (workspace.mode !== 'arrival') throw new AppError('请先将此文件切换为到货单识别。', 409);
  if (
    workspace.arrivalDocId &&
    receiptAi.store &&
    flowForImport.document(receiptAi.store, workspace.arrivalDocId).status !== 'draft'
  )
    throw new AppError('已确认或取消的到货单不能重新识别覆盖。', 409);
  const ai = receiptAi.settings.status();
  if (!ai.ready) throw new AppError(ai.message, 400, 'key_required');
  const original = await manager.original(id);
  const source = receiptAi.upload(original.bytes, original.fileName, actor);
  if (workspace.arrivalSourceId !== source.id)
    manager.linkArrival(id, {
      expectedRevision: workspace.revision,
      docId: workspace.arrivalDocId || null,
      sourceId: source.id,
    });
  return { workspace, source };
}
