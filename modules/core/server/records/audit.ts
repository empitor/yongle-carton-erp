import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { AUDIT_SOURCE, type AuditSource } from '../../shared/index.js';
import type { Actor } from '../http/actor.js';
import { AppError } from '../http/errors.js';
import { rows } from '../../schema/rows.js';
import type { Store } from '../storage/db.js';
import { count, exists, many } from '../storage/sqlite/sql.js';
import type { ModuleName } from './kinds/module-names.js';
import { assertRecordKind } from './kinds/record-kinds.js';

/** 一条审计记什么：动作、哪种记录、哪一条（不挂在某条记录上的写 null）、改前改后等明细 */
interface AuditEntry {
  action: string;
  entity: string;
  id: number | null;
  document: unknown;
}

/**
 * 业务审计（business_audit）：各模块的写操作办完都记一条，修改历史、财务操作记录按它展示。
 * 来源照账号上入口标的记（Actor.source），服务不自己写来源。at 是记的时间，默认现在。
 */
export function audit(store: Store, actor: Actor, { action, entity, id, document }: AuditEntry, at = new Date().toISOString()) {
  store.db
    .prepare(
      'INSERT INTO business_audit(at,actor_id,actor_name,source,action,entity,record_id,document) VALUES(?,?,?,?,?,?,?,?)',
    )
    .run(
      at,
      actor.id,
      actor.name,
      actor.source,
      action,
      entity,
      id,
      JSON.stringify(document),
    );
}

/** 入口给账号标上来源（助手、数据管理），服务拿这个账号办事，审计就记成这个来源。没登录的原样返回。 */
export function viaEntry<T extends Actor | null | undefined>(actor: T, source: AuditSource): T {
  return actor ? { ...actor, source } : actor;
}

type HistoryReader = (store: Store, ids: readonly number[]) => Map<number, { name: string; unit?: string }>;
const historyReaders = new Map<string, { owner: ModuleName; read: HistoryReader }>();
const auditRecordRow = rows.business_audit
  .pick({ id: true, at: true, actor_name: true, action: true, document: true })
  .extend({ source: z.enum(AUDIT_SOURCE) });
const auditTrailRow = auditRecordRow.extend({
  entity: rows.business_audit.shape.entity,
  record_id: rows.business_audit.shape.record_id,
});

export const auditHistory = {
  register(owner: ModuleName, readers: Record<string, HistoryReader>): void {
    const entries = Object.entries(readers);
    for (const [key] of entries) {
      const first = historyReaders.get(key);
      if (first) throw new AppError(`历史名称读口“${key}”已由${first.owner}登记。`, 500);
    }
    for (const [key, read] of entries) historyReaders.set(key, { owner, read });
  },
  read(store: Store, key: string, ids: readonly number[]): ReturnType<HistoryReader> {
    const entry = historyReaders.get(key);
    if (!entry) throw new AppError(`历史名称读口“${key}”未登记。`, 500);
    return entry.read(store, ids);
  },
  /** 按记录查最近的修改历史（走 (entity,record_id) 索引）。 */
  forRecord(store: Store, entity: string, id: number, limit: number) {
    return many(
      store.db,
      auditRecordRow,
      'SELECT id,at,actor_name,source,action,document FROM business_audit WHERE entity=? AND record_id=? ORDER BY id DESC LIMIT ?',
      entity, id, limit,
    );
  },
  /** 按 ISO 半开时间段与可选操作人分页查审计记录。 */
  trail(
    store: Store,
    filter: { from: string; to: string; actorName?: string },
    page: { limit: number; offset: number },
  ) {
    if (filter.actorName) {
      const total = count(
        store.db,
        'SELECT count(*) FROM business_audit WHERE at>=? AND at<? AND actor_name=?',
        filter.from, filter.to, filter.actorName,
      );
      const found = many(
        store.db,
        auditTrailRow,
        'SELECT id,at,actor_name,source,action,entity,record_id,document FROM business_audit WHERE at>=? AND at<? AND actor_name=? ORDER BY id DESC LIMIT ? OFFSET ?',
        filter.from, filter.to, filter.actorName, page.limit, page.offset,
      );
      return { total, rows: found };
    }
    const total = count(
      store.db,
      'SELECT count(*) FROM business_audit WHERE at>=? AND at<?',
      filter.from, filter.to,
    );
    const found = many(
      store.db,
      auditTrailRow,
      'SELECT id,at,actor_name,source,action,entity,record_id,document FROM business_audit WHERE at>=? AND at<? ORDER BY id DESC LIMIT ? OFFSET ?',
      filter.from, filter.to, page.limit, page.offset,
    );
    return { total, rows: found };
  },
  /** 按行号、动作和原始请求标识，核对写入的审计行是否还在。 */
  hasEntry(store: Store, entry: { id: number; action: string; path: string; value: string }): boolean {
    return exists(
      store.db,
      'SELECT 1 FROM business_audit WHERE id=? AND action=? AND json_extract(document,?)=?',
      entry.id, entry.action, entry.path, entry.value,
    );
  },
};

/**
 * 永久删除留的墓碑：谁、什么时候删了什么，给审计和“已永久删除”提示用；编号不复用由 AUTOINCREMENT 保证，不靠这张表。
 * entity 要是各模块登记过的记录种类（record-kinds.ts），没登记的报错。
 */
function rememberDeletedRecord(
  store: Store,
  actor: Actor,
  entity: string,
  row: { id: number; number?: string; name?: string },
  at = new Date().toISOString(),
) {
  assertRecordKind(entity);
  store.db
    .prepare('INSERT OR REPLACE INTO permanent_record_deletions(entity,record_id,deleted_at,actor_id,label) VALUES(?,?,?,?,?)')
    .run(
      entity,
      row.id,
      at,
      actor.id,
      row.number || row.name || String(row.id),
    );
}

const deletedId = rows.permanent_record_deletions.pick({ record_id: true });

export const deletedRecords = {
  remember: rememberDeletedRecord,
  has(db: DatabaseSync, entity: string, id: number) {
    return exists(db, 'SELECT 1 FROM permanent_record_deletions WHERE entity=? AND record_id=?', entity, id);
  },
  /** 一批编号里永久删除了的（列表批量组装用，一次查完） */
  among(db: DatabaseSync, entity: string, ids: readonly number[]) {
    if (!ids.length) return new Set<number>();
    const found = many(
      db,
      deletedId,
      'SELECT record_id FROM permanent_record_deletions WHERE entity=? AND record_id IN (SELECT value FROM json_each(?))',
      entity,
      JSON.stringify(ids),
    );
    return new Set(found.map((r) => r.record_id));
  },
};
