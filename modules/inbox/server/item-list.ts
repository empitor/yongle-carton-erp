import { rows } from '../schema/rows.js';
/**
 * 读收件：一行的结构和给页面、助手的视图，列表的筛选、页签数字和分页。
 */
import { z } from 'zod';
import type { DatabaseSync } from 'node:sqlite';
import { clampPage, count, many, parsePaging } from '../../core/server/index.js';
import {
  convertedKinds,
  inboxChannels,
  inboxFilterSchema,
  inboxKinds,
  inboxStatuses,
  type InboxItem,
  type InboxList,
  type InboxStatus,
} from '../shared/index.js';
import type { InboxOrderRef } from '../shared/inbox.js';

/** 收件一行：来源、类型、状态、转成什么按建表的取值收窄 */
export const itemRow = rows.inbox_items.extend({
  channel: z.enum(inboxChannels),
  kind: z.enum(inboxKinds),
  status: z.enum(inboxStatuses),
  converted_kind: z.enum(convertedKinds).nullable(),
});
export const fileRow = rows.inbox_items.pick({ file_name: true, file_mime: true }).extend({ content: rows.inbox_files.shape.content });
const statusCount = z.object({ status: z.enum(inboxStatuses), n: z.number() });

/**
 * 一行收件给页面和助手的样子；order 是建出的订单（item-orders.ts 按这一批算好），handledByName 是处理人的账号名
 * （service.ts 按这一批查好）
 */
export function itemView(row: z.infer<typeof itemRow>, order: InboxOrderRef | null, handledByName: string | null): InboxItem {
  return {
    id: row.id,
    channel: row.channel,
    externalId: row.external_id,
    senderId: row.sender_id,
    senderName: row.sender_name,
    conversation: row.conversation,
    kind: row.kind,
    text: row.text,
    fileName: row.file_name,
    fileMime: row.file_mime,
    fileSize: row.file_size,
    fileSha256: row.file_sha256,
    status: row.status,
    convertedKind: row.converted_kind,
    convertedRef: row.converted_ref,
    handledBy: row.handled_by,
    handledByName,
    handledAt: row.handled_at,
    version: row.version,
    receivedAt: row.received_at,
    createdAt: row.created_at,
    order,
  };
}

const searchFunctions = new WeakSet<DatabaseSync>();
// SQLite 内置 lower 只处理 ASCII。关键词和这一格都是 ASCII 时用内置的，否则沿用原列表的 JS 大小写规则。
// ?1 是关键词，?2 表示它是否为 ASCII，两值在所有搜索列之间共用。
const matches = (column: string) => `(CASE
  WHEN ?2 AND octet_length(${column}) = length(${column}) THEN instr(lower(${column}), lower(?1))
  ELSE instr(inbox_unicode_lower(${column}), inbox_unicode_lower(?1))
END > 0)`;
const searchClause = ` AND (${matches('sender_name')} OR ${matches('conversation')} OR ${matches('text')} OR ${matches('file_name')})`;

function registerSearch(db: DatabaseSync) {
  if (searchFunctions.has(db)) return;
  db.function('inbox_unicode_lower', { deterministic: true }, (value) =>
    typeof value === 'string' ? value.toLowerCase() : null,
  );
  searchFunctions.add(db);
}
/** 页签数字不受当前状态筛选影响，来源和关键词仍然生效；返回各状态的条数和当前状态筛出几条 */
function statusCounts(groups: z.infer<typeof statusCount>[], status: InboxStatus | undefined) {
  const counts: Record<InboxStatus, number> = { pending: 0, converted: 0, ignored: 0 };
  let filteredRecords = 0;
  for (const group of groups) {
    counts[group.status] = group.n;
    if (!status || status === group.status) filteredRecords += group.n;
  }
  return { counts, filteredRecords };
}
/** 筛一页收件；view 把这一页的行整理成视图（建出的订单按整页一起查） */
export function listInbox(
  db: DatabaseSync,
  filters: z.input<typeof inboxFilterSchema>,
  query: unknown,
  view: (found: z.infer<typeof itemRow>[]) => InboxItem[],
): InboxList {
  const f = inboxFilterSchema.parse(filters),
    paging = parsePaging(query);
  registerSearch(db);
  const { q, channel } = f;
  const scope = 'WHERE 1=1' + (q ? searchClause : '') + (channel ? ' AND channel = ?' : '');
  const params = [...(q ? [q, Number(/^[\x01-\x7f]*$/.test(q))] : []), ...(channel ? [channel] : [])];
  const totalRecords = count(db, 'SELECT COUNT(*) FROM inbox_items');
  const groups = many(db, statusCount, `SELECT status, COUNT(*) AS n FROM inbox_items ${scope} GROUP BY status`, ...params);
  const { counts, filteredRecords } = statusCounts(groups, f.status);
  const page = paging.page && clampPage(paging.page, paging.pageSize, filteredRecords);
  // 显式 sort 沿用旧分页比较器；收件记录没有 name、number 或交期字段。
  const sort = page ? paging.sort ?? null : null;
  const order = sort === 'oldest' ? 'id ASC' : sort === null ? 'received_at DESC, id DESC' : 'id DESC';
  const statusClause = f.status ? ' AND status = ?' : '';
  const found = many(
    db,
    itemRow,
    `SELECT * FROM inbox_items ${scope}${statusClause} ORDER BY ${order} LIMIT ? OFFSET ?`,
    ...params,
    ...(f.status ? [f.status] : []),
    page ? paging.pageSize : -1,
    page ? (page - 1) * paging.pageSize : 0,
  );
  return {
    rows: view(found), filteredRecords,
    ...(page ? { page, pageSize: paging.pageSize } : {}), totalRecords, counts,
  };
}
