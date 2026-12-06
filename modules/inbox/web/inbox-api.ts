import { DEFAULT_PAGE_SIZE } from '../../core/shared/index';
import { call, readAuthState } from '../../core/web/index';
import {
  inboxChannels,
  type BotChannel,
  type ConvertedKind,
  type InboxApi,
  type InboxStatus,
} from '../shared/index';

/** 收件箱的请求（/inbox 下，接口表 modules/inbox/shared/inbox-api.ts），页面和服务接口都从这里发。 */
const inbox = call<InboxApi>();

/** 列表的筛选：处理状态、来源（空是全部）、关键词、页码 */
export type InboxFilter = { status: InboxStatus; channel: string; q: string; page: number };

/** 一页列表：rows、各状态的条数 counts、page、filteredRecords */
export function readInbox({ status, channel, q, page }: InboxFilter, pageSize = DEFAULT_PAGE_SIZE) {
  return inbox('GET /inbox', {
    query: { status, page, pageSize, channel: inboxChannels.find((c) => c === channel), q: q.trim() || undefined },
  });
}
export const readInboxItem = (id: number) => inbox('GET /inbox/:id', { params: { id } });
/** 消息来源：手动和各家机器人，带连没连上 */
export const readInboxChannels = () => inbox('GET /inbox/channels');
export const inboxFileUrl = (id: number) => inbox.href('GET /inbox/:id/file', { params: { id } });

/** 改处理状态（标为已处理、忽略、恢复待处理）；从收件新建订单走 createInboxOrder */
export const setInboxStatus = (row: { id: number; version: number }, status: InboxStatus) =>
  inbox('POST /inbox/:id/status', { params: { id: row.id }, body: { status, expectedVersion: row.version } });

/** 交给 AI 识别：建一份识别文件，返回 workspaceId */
export const convertInboxItem = (row: { id: number; version: number }, kind: ConvertedKind) =>
  inbox('POST /inbox/:id/convert', { params: { id: row.id }, body: { kind, expectedVersion: row.version } });

/**
 * 从收件新建订单：订单和“已处理”一个请求办成；requestId 是订单编辑窗这一次的防重复请求号。
 * 回标好的收件（详情立刻换成它）和新订单。
 */
export const createInboxOrder = (
  row: { id: number; version: number },
  order: Record<string, unknown>,
  requestId: string,
) => inbox('POST /inbox/:id/order', { params: { id: row.id }, body: { expectedVersion: row.version, requestId, order } });
/** 这张订单是从哪几条收件来的 */
export const readOrderSources = (orderId: number) => inbox('GET /inbox/by-order/:orderId', { params: { orderId } });

export const addInboxText = (text: string) => inbox('POST /inbox', { body: { text } });

/** 一份份上传到收件箱（凭证先读一次） */
export async function uploadInboxFiles(files: File[]) {
  const { csrf } = await readAuthState();
  for (const file of files)
    await inbox.upload(
      'POST /inbox/upload',
      { query: { name: file.name }, file },
      { token: csrf, contentType: file.type, failure: file.name + ' 上传失败' },
    );
}

/** 消息接入：各家机器人的设置和连接状态 */
export const readBots = () => inbox('GET /inbox/bots');
export const saveBot = (channel: BotChannel, body: InboxApi['POST /inbox/bots/:channel']['body']) =>
  inbox('POST /inbox/bots/:channel', { params: { channel }, body });
