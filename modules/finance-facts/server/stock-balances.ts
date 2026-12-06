import type { DatabaseSync } from 'node:sqlite';
import { operationsForFinanceFacts } from '../../operations/server/index.js';
import type { BalanceScope } from './sockets/finance-facts.js';
import { sourceExclusion, stockIdentity } from './stock-movements.js';

/** 期末有过流水的库存品，连同期初数量。 */
export function balancesBefore(db: DatabaseSync, q: BalanceScope) {
  const balances = operationsForFinanceFacts.balances(db, {
    before: q.start, eligibleThrough: q.end, cutoff: q.asOf, excludeSources: sourceExclusion(q.excludeSources),
  });
  return balances.map((row) => ({ stockId: row.id, name: row.name, ...stockIdentity(row), quantity: row.qty }));
}
