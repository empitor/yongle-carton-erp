import { rows } from '../../schema/rows.js';
import { z } from 'zod';
import { many, one, parseStoredJson, type Store } from '../../../core/server/index.js';
import type { Actor } from '../../../core/server/index.js';
import { arrivalSourceDocument } from '../../shared/arrival-source-document.js';

/**
 * AI 识别用的原件（供应商送货单）存在单据流转的原件表（flow_sources）里：
 * 到货单要校验原件还在、内容没改过，并按文件指纹防止同一张送货单重复入库。
 * 识别导入上传、读取原件、保存识别结果都调这里。
 * 种类（现在只有到货原件 arrival）只存在 kind 列里，建了就不变；document 里不再带 kind。
 */
/** 原件的种类（flow_sources.kind）能存的全部值，和建表里的 CHECK 一致（tests/checks/schema-constraints.test.ts 比对） */
export const flowSourceKinds = ['arrival'] as const;
type SourceKind = (typeof flowSourceKinds)[number];
type SourceDocument = z.input<typeof arrivalSourceDocument> & { kind?: SourceKind };

const documentLocation = (id: string) => `flow_sources.document（${id}）`;

/** 先校验，再写原对象。kind 归列负责，其余字段照原样保存。 */
function documentText(id: string, document: SourceDocument) {
  const parsed = arrivalSourceDocument.safeParse(document);
  if (!parsed.success) {
    const rules = parsed.error.issues.map((i) => (i.path.length ? i.path.join('.') : '（整体）') + '：' + i.message);
    console.error('[单据流转] 要写进库的数据和结构对不上，没有写：' + documentLocation(id) + '；' + rules.join('；'));
    throw new Error('要写进库的数据和结构对不上：' + documentLocation(id));
  }
  const { kind: _kind, ...content } = document;
  return JSON.stringify(content);
}

function readDocument(id: string, document: string) {
  return parseStoredJson(arrivalSourceDocument, document, documentLocation(id));
}

export function insertSource(
  store: Store,
  s: { id: string; kind: SourceKind; fileName: string; hash: string; format: string; bytes: Uint8Array; document: SourceDocument; actor: Actor },
) {
  store.db
    .prepare('INSERT INTO flow_sources(id,kind,file_name,hash,format,bytes,document,actor_id,created_at) VALUES(?,?,?,?,?,?,?,?,?)')
    .run(s.id, s.kind, s.fileName, s.hash, s.format, s.bytes, documentText(s.id, s.document), s.actor.id, new Date().toISOString());
}

/** 保存识别结果或失败记录（document 是整份替换，不碰 kind 列） */
export function updateSourceDocument(store: Store, id: string, document: SourceDocument) {
  store.db.prepare('UPDATE flow_sources SET document=? WHERE id=?').run(documentText(id, document), id);
}

type ArrivalSourceScope = { ids: readonly string[] } | { hash: string } | { all: true };
const sourceRow = rows.flow_sources.pick({ id: true, hash: true, format: true, document: true })
  .extend({ fileName: rows.flow_sources.shape.file_name, createdAt: rows.flow_sources.shape.created_at });
const columns = 'SELECT id,file_name AS fileName,hash,format,document,created_at AS createdAt FROM flow_sources WHERE kind=?';
const arrivalKind: SourceKind = 'arrival';

/** 不带原件文件；按哈希取最新一条，列表按上传时间倒序。 */
export function arrivalSources(store: Store, scope: ArrivalSourceScope) {
  const view = ({ document, ...source }: z.output<typeof sourceRow>) => ({ ...source, ...readDocument(source.id, document) });
  if ('ids' in scope) {
    if (!scope.ids.length) return [];
    return many(store.db, sourceRow, columns + ' AND id IN (SELECT value FROM json_each(?))', arrivalKind, JSON.stringify(scope.ids)).map(view);
  }
  if ('hash' in scope)
    return many(store.db, sourceRow, columns + ' AND hash=? ORDER BY created_at DESC LIMIT 1', arrivalKind, scope.hash).map(view);
  return many(store.db, sourceRow, columns + ' ORDER BY created_at DESC', arrivalKind).map(view);
}

/** 真实识别时才读取文件字节。 */
export function arrivalSourceFile(store: Store, id: string) {
  const source = one(
    store.db, rows.flow_sources.pick({ file_name: true, hash: true, bytes: true, document: true }),
    'SELECT file_name,hash,bytes,document FROM flow_sources WHERE id=? AND kind=?', id, arrivalKind,
  );
  return source && { ...source, document: readDocument(id, source.document) };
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
