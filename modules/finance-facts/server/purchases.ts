import type { DatabaseSync } from 'node:sqlite';
import type { purchaseReturnStatuses } from '../../flow/shared/index.js';
import { flowForFinanceFacts } from '../../flow/server/index.js';
import { operationsForFinanceFacts } from '../../operations/server/index.js';

const returnStatuses = {
  confirmed: 'confirmed',
  reversed: 'reversed',
} as const satisfies Record<(typeof purchaseReturnStatuses)[number], string>;

/** 补扫先取原文，再逐张解析，单张损坏时仍可继续处理同批其他退货。 */
function returns(
  db: DatabaseSync,
  by: Parameters<typeof flowForFinanceFacts.returnRows>[1],
  ids: readonly number[],
  status?: keyof typeof returnStatuses,
) {
  return flowForFinanceFacts.returnRows(db, by, ids, status).map((row) => ({ ...row, status: returnStatuses[row.status] }));
}

export const purchases = {
  lines: operationsForFinanceFacts.purchaseLines,
  returnsOfArrivals: (db: DatabaseSync, ids: readonly number[]) => returns(db, 'arrivalId', ids),
  /** 按编号读退货单（带原文）；给了 status 只读这个状态的 */
  returnRows: (db: DatabaseSync, ids: readonly number[], status?: keyof typeof returnStatuses) => returns(db, 'id', ids, status),
  returnLines: flowForFinanceFacts.readReturnLines,
  hasConfirmedReturn: flowForFinanceFacts.hasConfirmedReturn,
};
