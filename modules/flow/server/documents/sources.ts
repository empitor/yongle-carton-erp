import { rows } from '../../schema/rows.js';
import { z } from 'zod';
import { many, one, type Store } from '../../../core/server/index.js';
import type { Actor } from '../../../core/server/index.js';

/**
 * AI 识别用的原件（供应商送货单）存在单据流转的原件表（flow_sources）里：
 * 到货单要校验原件还在、内容没改过，并按文件指纹防止同一张送货单重复入库。
 * 识别导入上传、读取原件、保存识别结果都调这里。
 * 种类（现在只有到货原件 arrival）只存在 kind 列里，建了就不变；document 里不再带 kind。
 */
/** 原件的种类（flow_sources.kind）能存的全部值，和建表里的 CHECK 一致（tests/schema-constraints.test.ts 比对） */
export const flowSourceKinds = ['arrival'] as const;
type SourceKind = (typeof flowSourceKinds)[number];

/** 识别结果是个对象（键是文字）时才有 kind 要剥 */
const objectDocument = z.record(z.string(), z.unknown());
/** document 里的 kind 由列负责，写入前剥掉，免得两处不一致（表上有 CHECK 拦着）。 */
function withoutKind(document: unknown) {
  const parsed = objectDocument.safeParse(document);
  if (!parsed.success) return document;
  const { kind: _kind, ...rest } = parsed.data;
  return rest;
}

export function insertSource(
  store: Store,
  s: { id: string; kind: SourceKind; fileName: string; hash: string; format: string; bytes: Uint8Array; document: unknown; actor: Actor },
) {
  store.db
    .prepare('INSERT INTO flow_sources(id,kind,file_name,hash,format,bytes,document,actor_id,created_at) VALUES(?,?,?,?,?,?,?,?,?)')
    .run(s.id, s.kind, s.fileName, s.hash, s.format, s.bytes, JSON.stringify(withoutKind(s.document)), s.actor.id, new Date().toISOString());
}

/** 保存识别结果或失败记录（document 是整份替换，不碰 kind 列） */
export function updateSourceDocument(store: Store, id: string, document: unknown) {
  store.db.prepare('UPDATE flow_sources SET document=? WHERE id=?').run(JSON.stringify(withoutKind(document)), id);
}

type ArrivalSourceScope = { ids: readonly string[] } | { hash: string } | { all: true };
const sourceRow = rows.flow_sources.pick({ id: true, hash: true, format: true, document: true })
  .extend({ fileName: rows.flow_sources.shape.file_name, createdAt: rows.flow_sources.shape.created_at });
const columns = 'SELECT id,file_name AS fileName,hash,format,document,created_at AS createdAt FROM flow_sources WHERE kind=?';
const arrivalKind: SourceKind = 'arrival';

/** 不带原件文件；按哈希取最新一条，列表按上传时间倒序。 */
export function arrivalSources(store: Store, scope: ArrivalSourceScope) {
  if ('ids' in scope) {
    if (!scope.ids.length) return [];
    return many(store.db, sourceRow, columns + ' AND id IN (SELECT value FROM json_each(?))', arrivalKind, JSON.stringify(scope.ids));
  }
  if ('hash' in scope)
    return many(store.db, sourceRow, columns + ' AND hash=? ORDER BY created_at DESC LIMIT 1', arrivalKind, scope.hash);
  return many(store.db, sourceRow, columns + ' ORDER BY created_at DESC', arrivalKind);
}

/** 真实识别时才读取文件字节。 */
export function arrivalSourceFile(store: Store, id: string) {
  return one(
    store.db, rows.flow_sources.pick({ file_name: true, hash: true, bytes: true, document: true }),
    'SELECT file_name,hash,bytes,document FROM flow_sources WHERE id=? AND kind=?', id, arrivalKind,
  );
}

/** 文件列表只取识别进度，不读取结果正文。 */
export function arrivalSourceStates(store: Store, ids: readonly string[]) {
  if (!ids.length) return new Map<string, { id: string; errorState: string | undefined; recognized: boolean }>();
  const found = many(
    store.db, z.object({ id: z.string(), errorState: z.string().nullable(), recognized: z.number() }),
    `SELECT id,json_extract(document,'$.lastError.state') AS errorState,
      CASE json_type(document,'$.result')
        WHEN 'object' THEN 1 WHEN 'array' THEN 1 WHEN 'true' THEN 1
        WHEN 'text' THEN json_extract(document,'$.result')<>'' WHEN 'integer' THEN json_extract(document,'$.result')<>0
        WHEN 'real' THEN json_extract(document,'$.result')<>0 ELSE 0 END AS recognized
      FROM flow_sources WHERE kind=? AND id IN (SELECT value FROM json_each(?))`,
    arrivalKind, JSON.stringify(ids),
  );
  return new Map(found.map((r) => [r.id, { id: r.id, errorState: r.errorState ?? undefined, recognized: !!r.recognized }]));
}
