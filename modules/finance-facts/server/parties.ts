import type { DatabaseSync } from 'node:sqlite';
import { operationsForFinanceFacts } from '../../operations/server/index.js';
import { salesForFinanceFacts } from '../../sales/server/index.js';
import type { PartyKind } from './sockets/finance-facts.js';

/** 编号类型保留原样，归档的单位也能查到名称。 */
function names<K extends number | string>(db: DatabaseSync, kind: PartyKind, ids: readonly K[]): Map<K, string> {
  return kind === 'customer' ? salesForFinanceFacts.customerNames(db, ids) : operationsForFinanceFacts.supplierNames(db, ids);
}

/** 财务下拉只列未归档的往来单位。 */
function options(db: DatabaseSync, kind: PartyKind) {
  return kind === 'customer' ? salesForFinanceFacts.customerOptions(db) : operationsForFinanceFacts.supplierOptions(db);
}

export const parties = { names, options };
