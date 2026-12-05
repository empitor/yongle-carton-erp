import { z } from 'zod';
import { call, readEventStream, responseData, tokenRequest, uploadFile } from '../../core/web/index';
import { AI_HTTP_TIMEOUT_MS, type AiProgress } from '../../ai/shared/index';
import {
  aiProgressSchema,
  importWorkspaceViewSchema,
  type ArrivalSource,
  type ImportPreview,
  type ImportsApi,
  type ImportWorkspaceView as Workspace,
  type workspaceEnqueueSchema,
} from '../shared/index';
import type { FileMode } from './fileStatus';

/**
 * AI 导入工作区的请求（/api/ai/imports 下），页面和 hook 都从这里发，不自己拼地址。
 * 按接口表（modules/import/shared/imports-api.ts）经 call({ aiToken }) 发：写入带工作区自己的页面凭证
 * （列表回答里的 csrfToken，放在请求头 X-ERP-AI-Token），读不要凭证。
 * 识别边算边推进度，回的是事件流，call 只读 JSON，这两处（streamRequest）直接经 tokenRequest 发、按事件流读。
 * 每次请求等到 AI_HTTP_TIMEOUT_MS 为止。
 */

type Options = {
  /** 工作区凭证：写入时要 */
  token?: string;
  signal?: AbortSignal;
  /** 服务端没给说明时显示的话 */
  failure?: string;
};
/** 这次请求的停止信号：AI_HTTP_TIMEOUT_MS 到了，或调用方停了 */
function limit(signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(AI_HTTP_TIMEOUT_MS);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}
/** 按接口表发的一次请求；失败时错误带上 status、code 和原始返回（如新建撞上已有档案时的 candidates） */
const imports = ({ token = '', signal, failure = '操作失败' }: Options = {}) =>
  call<ImportsApi>({ aiToken: token, failure, signal: limit(signal) });

/** 识别的事件流没读到结果就断了：服务器那边可能已经存了，让人重新加载看 */
const recognitionInterrupted = '流式响应中断，没收到完整识别结果；请重新加载确认状态';
/** 识别（流式）：progress 交给 onProgress，只认收到 result 才算完成 */
async function streamRequest<T>(url: string, token: string, body: unknown, onProgress: (p: AiProgress) => void) {
  const r = await tokenRequest(url, token, body, limit());
  if (r.ok && r.headers.get('content-type')?.includes('text/event-stream'))
    return readEventStream<T>(r, (event, data) => showProgress(event, data, onProgress), recognitionInterrupted);
  return responseData<T>(r, '操作失败');
}
/** 进度只用来显示：认不出的那一条不显示，不挡识别 */
function showProgress(event: string, data: unknown, onProgress: (p: AiProgress) => void) {
  if (event !== 'progress') return;
  const progress = aiProgressSchema.safeParse(data);
  if (progress.success) onProgress(progress.data);
}

const base = '/api/ai/imports';

/** 工作区列表：凭证、AI 状态、文件、归档、读不出来的、识别队列 */
export const readImports = () => imports()('GET /ai/imports');
export const readWorkspace = (id: string) => imports()('GET /ai/imports/:id', { params: { id } });
/** 原件：下载，图片加 ?view=image 直接显示 */
export const workspaceFileUrl = (id: string) => base + '/' + id + '/file';
export const failureDownloadUrl = (id: string) => base + '/diagnostics/' + id + '?download=1';

/** 对一份文件办的事（POST /ai/imports/:id/<办的事>）：改识别类型、排队识别、保存修改、撤回、保存对应、取消、关联到货单 */
type WorkspaceAction = 'mode' | 'enqueue' | 'edit' | 'undo' | 'mapping' | 'cancel' | 'arrival/link';
type ActionKey<A extends WorkspaceAction> = `POST /ai/imports/:id/${A}`;
/** 这件事的正文：都带打开时的版本号 expectedRevision */
type ActionBody<A extends WorkspaceAction> = ImportsApi[ActionKey<A>]['body'];
/** 这几件事都回整份工作区 */
export const workspaceAction = <A extends WorkspaceAction>(token: string, id: string, action: A, body: ActionBody<A>) =>
  imports({ token })<ActionKey<WorkspaceAction>>(`POST /ai/imports/:id/${action}`, { params: { id }, body });

/** 当场识别订单（流式，边收边经 onProgress 报进度）；force 为真时覆盖已有结果 */
export const analyzeWorkspace = (
  token: string,
  id: string,
  body: z.input<typeof workspaceEnqueueSchema> & { force?: boolean },
  onProgress: (p: AiProgress) => void,
) => streamRequest<Workspace>(base + '/' + id + '/analyze', token, { ...body, stream: true }, onProgress);

/** 到货单识别（流式），回到货原件的识别记录；force 为真时覆盖已有结果 */
export const recognizeArrivalFile = (token: string, id: string, force: boolean, onProgress: (p: AiProgress) => void) =>
  streamRequest<ArrivalSource>(base + '/' + id + '/arrival/recognize', token, { stream: true, force }, onProgress);

/**
 * 导入订单的预览（按这一版识别结果生成），和按预览正式导入（带回预览的识别版本和摘要，预览以后数据变了会被拒）。
 * batch：批量导入时这一批里前面已经导入了的几份（用它们刚建的、资料完全一样的产品），单份导入是空的；预览和导入要给同一份。
 */
export const previewImport = (token: string, id: string, revision: number, batch: string[]) =>
  imports({ token })('POST /ai/imports/:id/preview', { params: { id }, body: { expectedRevision: revision, batch } });
export const executeImport = (token: string, id: string, preview: ImportPreview, distinctProducts: string[], batch: string[]) =>
  imports({ token })('POST /ai/imports/:id/execute', {
    params: { id },
    body: {
      expectedRevision: preview.plan.source.revision,
      previewDigest: preview.previewDigest,
      acknowledged: true,
      distinctProducts,
      batch,
    },
  });

/** 客户、产品的候选档案 */
export const readMatches = (id: string, signal: AbortSignal) =>
  imports({ signal, failure: '读取失败' })('GET /ai/imports/:id/matches', { params: { id } });
/** 按标准订单检查：还要补的、能后补的提示（还没识别是 null） */
export const readStandardOrder = (id: string) => imports()('GET /ai/imports/:id/standard-order', { params: { id } });

/** 识别失败记录，一页 FAILURE_PAGE（modules/import/shared）条；给了 workspaceId 只看这份文件的 */
export const readFailures = (offset: number, workspaceId: string) =>
  imports({ failure: '读取识别失败记录失败' })('GET /ai/imports/diagnostics', {
    query: { offset, ...(workspaceId ? { workspaceId } : {}) },
  });

/** 上传的回答（上传地址收原始字节，不在接口表里，按结构认）：这份工作区，撞上还没处理的同一份文件时带 duplicate */
const uploaded = z.object({ duplicate: z.boolean().optional(), workspace: importWorkspaceViewSchema });
/** 上传一份原件；mode 是新文件按哪种类型识别。回答：是不是撞上了还没处理的同一份文件、这份工作区 */
export async function uploadWorkspaceFile(token: string, file: File, mode: FileMode) {
  const reply = uploaded.safeParse(
    await uploadFile(base + '/upload', file, {
      token,
      tokenHeader: 'X-ERP-AI-Token',
      signal: AbortSignal.timeout(AI_HTTP_TIMEOUT_MS),
      headers: { 'X-File-Name': encodeURIComponent(file.name), 'X-Import-Mode': mode },
      failure: file.name + ' 上传失败',
    }),
  );
  if (!reply.success) throw new Error(file.name + ' 已上传，但读不出结果，请刷新后查看。');
  return { duplicate: reply.data.duplicate === true, workspace: reply.data.workspace };
}

/** 批量归档、恢复、永久删除的逐份结果 */
export type RemovalResult = ImportsApi['POST /ai/imports/batch']['response']['results'][number];
type ChangeAction = 'archive' | 'restore' | 'delete';
/**
 * 识别文件的归档、恢复、永久删除：AI 导入页和数据管理都走这里。
 * 归档、恢复的写法同单据、档案的批量归档；永久删除只给本机管理员。token 不给就现读工作区凭证。
 */
export async function changeWorkspaceFiles(action: ChangeAction, items: { id: string; version: number }[], token?: string) {
  const send = imports({ token: token ?? (await readImports()).csrfToken });
  return action === 'delete'
    ? send('POST /ai/imports/delete-many', { body: { items } })
    : send('POST /ai/imports/batch', { body: { action, acknowledged: true, items } });
}
