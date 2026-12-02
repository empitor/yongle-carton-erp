import type { DatabaseSync } from 'node:sqlite';
import { operationsReads } from '../../operations/server/index.js';
import { sourceExclusion, type RecordingCutoff, type SourceExclusion } from './stock-movements.js';

type BalanceScope = { start: string; end: string; asOf?: RecordingCutoff; excludeSources?: SourceExclusion };

/** 期末有过流水的库存品，连同期初数量。 */
export function balancesBefore(db: DatabaseSync, q: BalanceScope) {
  const balances = operationsReads.balances(db, {
    before: q.start, eligibleThrough: q.end, cutoff: q.asOf, excludeSources: sourceExclusion(q.excludeSources),
  });
  return balances.map(({ id, name, kind, unit, qty }) => ({ stockId: id, name, kind, unit, quantity: qty }));
}

/** 启用月的期初非零结存。 */
export function openingBalances(db: DatabaseSync, before: string, excludeSources?: SourceExclusion) {
  return operationsReads.balances(db, { before, nonzeroOnly: true, excludeSources: sourceExclusion(excludeSources) });
}
