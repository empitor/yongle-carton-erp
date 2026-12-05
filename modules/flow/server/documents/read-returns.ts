import type { DatabaseSync } from 'node:sqlite';
import { purchaseReturnStatuses } from '../../shared/index.js';
import { exists, many } from '../../../core/server/index.js';
import { readReturnDocument, returnRow } from './return-document.js';

const returnText = returnRow.pick({
  id: true, number: true, arrival_id: true, date: true, updated_at: true, document: true, status: true,
});

/** 按编号或到货单圈退货单（带原文）；给了 status 只取这个状态的，不读别的原文 */
export function returnRows(
  db: DatabaseSync,
  by: 'id' | 'arrivalId',
  ids: readonly number[],
  status?: (typeof purchaseReturnStatuses)[number],
) {
  if (!ids.length) return [];
  const sql = by === 'id'
    ? `SELECT id,number,arrival_id,status,date,updated_at,document FROM purchase_returns
        WHERE id IN (SELECT value FROM json_each(?1)) AND (?2 IS NULL OR status=?2) ORDER BY id`
    : `SELECT id,number,arrival_id,status,date,updated_at,document FROM purchase_returns
        WHERE arrival_id IN (SELECT value FROM json_each(?1)) AND (?2 IS NULL OR status=?2) ORDER BY id`;
  return many(db, returnText, sql, JSON.stringify(ids), status ?? null).map((r) => ({
    id: r.id, number: r.number, arrivalId: r.arrival_id, status: r.status,
    date: r.date, updatedAt: r.updated_at, document: r.document,
  }));
}

export function hasConfirmedReturn(db: DatabaseSync, arrivalId: number): boolean {
  const confirmed: (typeof purchaseReturnStatuses)[number] = 'confirmed';
  return exists(db, 'SELECT 1 FROM purchase_returns WHERE arrival_id=? AND status=? LIMIT 1', arrivalId, confirmed);
}

export function readReturnLines(row: Parameters<typeof readReturnDocument>[0]) {
  return readReturnDocument(row).lines.map(({ lineIndex, quantity }) => ({ lineIndex, quantity }));
}
