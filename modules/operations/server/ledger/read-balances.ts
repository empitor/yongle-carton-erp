import { rows } from '../../schema/rows.js';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { operationsForAssistant } from '../../shared/index.js';
import { many } from '../../../core/server/index.js';
import { excludingSources, recordingArgs, sourceExclusionArgs, throughRecording, type Cutoff, type SourceExclusion } from './read-movements.js';

type BalanceScope = { before: string; cutoff?: Cutoff; excludeSources?: SourceExclusion };
type EligibleBalanceQuery = BalanceScope & { eligibleThrough: string; nonzeroOnly?: never };
type NonzeroBalanceQuery = BalanceScope & { nonzeroOnly: true; eligibleThrough?: never };
type BalanceQuery = EligibleBalanceQuery | NonzeroBalanceQuery;

const stock = rows.stock_items;
const eligibleBalance = stock.extend({ kind: z.enum(operationsForAssistant.stockKinds), qty: z.number() });
const nonzeroBalance = z.object({ stockId: stock.shape.id, name: stock.shape.name, unit: stock.shape.unit, quantity: z.number() });
const includedMovement = `m.date<? AND ${throughRecording} AND ${excludingSources}`;

export function balances(db: DatabaseSync, q: EligibleBalanceQuery): z.output<typeof eligibleBalance>[];
export function balances(db: DatabaseSync, q: NonzeroBalanceQuery): z.output<typeof nonzeroBalance>[];
export function balances(db: DatabaseSync, q: BalanceQuery) {
  const params = [q.before, ...recordingArgs(q.cutoff), ...sourceExclusionArgs(q.excludeSources)];
  if (q.nonzeroOnly) {
    return many(
      db, nonzeroBalance,
      `SELECT s.id AS stockId,s.name,s.unit,coalesce(sum(m.delta_units),0) AS quantity FROM stock_items s
        JOIN stock_movements m ON m.item_id=s.id AND ${includedMovement}
        GROUP BY s.id HAVING quantity<>0 ORDER BY s.kind DESC,s.name`,
      ...params,
    );
  }
  // 期末是否有过流水和期初算哪些流水是两个条件。
  return many(
    db, eligibleBalance,
    `SELECT s.*,coalesce((SELECT sum(m.delta_units) FROM stock_movements m WHERE m.item_id=s.id
        AND ${includedMovement}),0) AS qty FROM stock_items s
      WHERE EXISTS (SELECT 1 FROM stock_movements WHERE item_id=s.id AND date<=?)`,
    ...params, q.eligibleThrough,
  );
}
