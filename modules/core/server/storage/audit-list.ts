import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { clampPage } from '../http/paging.js';
import { rows } from '../../schema/rows.js';
import { count, many, parseStoredJson } from './sqlite/sql.js';

type AuditFilter = {
  entities: readonly string[];
  actorId?: string;
  from?: string;
  to?: string;
  entity?: string;
  recordId?: number;
};
type AuditPaging = { page?: number; pageSize: number };

// 页面按北京时间的自然日筛选。非标准时间戳仍按已有的日期前缀比较。
const localDate = "coalesce(date(at,'+8 hours'),substr(at,1,10))";
const filteredAudit = `FROM business_audit WHERE entity IN (SELECT value FROM json_each(?))
  AND (? IS NULL OR actor_id=?) AND (? IS NULL OR ${localDate}>=?)
  AND (? IS NULL OR ${localDate}<=?) AND (? IS NULL OR entity=?) AND (? IS NULL OR record_id=?)`;

export function businessAuditPage(db: DatabaseSync, filter: AuditFilter, { page: requestedPage = 1, pageSize }: AuditPaging) {
  if (!filter.entities.length) return { rows: [], page: 1, pageSize, filteredRecords: 0 };
  const { actorId = null, from = null, to = null, entity = null, recordId = null } = filter;
  const args = [JSON.stringify(filter.entities), actorId, actorId, from, from, to, to, entity, entity, recordId, recordId];
  const total = count(db, 'SELECT count(*) ' + filteredAudit, ...args);
  const page = clampPage(requestedPage, pageSize, total);
  const found = many(
    db, rows.business_audit, 'SELECT * ' + filteredAudit + ' ORDER BY id DESC LIMIT ? OFFSET ?',
    ...args, pageSize, (page - 1) * pageSize,
  );
  const records = found.map((row) => ({
    ...row, document: parseStoredJson(z.json(), row.document, `business_audit.document（第 ${row.id} 条）`),
  }));
  return { rows: records, page, pageSize, filteredRecords: total };
}
