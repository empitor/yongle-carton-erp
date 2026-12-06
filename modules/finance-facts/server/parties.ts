import type { DatabaseSync } from 'node:sqlite';
import { operationsReads } from '../../operations/server/index.js';
import { salesReads } from '../../sales/server/index.js';
import type { PartyKind } from './sockets/finance-facts.js';

/** 编号类型保留原样，归档的单位也能查到名称。 */
function names<K extends number | string>(db: DatabaseSync, kind: PartyKind, ids: readonly K[]): Map<K, string> {
  return kind === 'customer' ? salesReads.customerNames(db, ids) : operationsReads.supplierNames(db, ids);
}

/** 财务下拉只列未归档的往来单位。 */
function options(db: DatabaseSync, kind: PartyKind) {
  return kind === 'customer' ? salesReads.customerOptions(db) : operationsReads.supplierOptions(db);
}

export const parties = { names, options };
