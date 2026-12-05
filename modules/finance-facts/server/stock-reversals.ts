import type { DatabaseSync } from 'node:sqlite';
import { flowStatus, type FlowKind } from '../../flow/shared/index.js';
import { movementSource } from '../../operations/shared/index.js';
import { flowReads } from '../../flow/server/index.js';
import { operationsReads } from '../../operations/server/index.js';
import { type RecordingCutoff, type SourceExclusion, withCustomers } from './stock-movements.js';

type OriginalKey = { sourceId: string; itemId: number };
type OriginMatch = Pick<Parameters<typeof operationsReads.originalMovements>[1][number], 'origin' | 'sign'>;
const reversalMatches = {
  arrival: { origin: movementSource.arrival, sign: 'in' },
  delivery: { origin: movementSource.delivery, sign: 'out' },
  production: { origin: movementSource.production, sign: 'out' },
} satisfies Partial<Record<FlowKind, OriginMatch>>;
const completionMatches = { production: { origin: movementSource.production, sign: 'in' } } satisfies Partial<Record<FlowKind, OriginMatch>>;

/** 单据按 id 匹配，查流水仍用 requestedId 原文。结果与传入的键逐项对应。 */
function originalRows(db: DatabaseSync, keys: readonly OriginalKey[], matches: Partial<Record<FlowKind, OriginMatch>>) {
  const sources = [...new Set(keys.map((key) => key.sourceId))];
  const docs = new Map(flowReads.documentsByIds(db, sources).map((doc) => [doc.requestedId, doc.kind]));
  const positions: number[] = [];
  const wanted = keys.flatMap((key, i) => {
    const kind = docs.get(key.sourceId);
    const match = kind === undefined ? undefined : matches[kind];
    if (!match) return [];
    positions.push(i);
    return [{ ...key, ...match }];
  });
  const groups: ReturnType<typeof operationsReads.originalMovements> = keys.map(() => []);
  operationsReads.originalMovements(db, wanted).forEach((rows, i) => { groups[positions[i]] = rows; });
  return groups;
}

export function reversalOriginals(db: DatabaseSync, keys: readonly OriginalKey[]) {
  const groups = originalRows(db, keys, reversalMatches);
  const movements = withCustomers(db, groups.flat());
  let offset = 0;
  return groups.map((rows) => {
    const start = offset;
    offset += rows.length;
    return movements.slice(start, offset);
  });
}

export function completionOriginals(db: DatabaseSync, keys: readonly OriginalKey[]) {
  return originalRows(db, keys, completionMatches).map((group) => group.map(({ id, delta_units, date }) => ({
    id, quantity: delta_units, date,
  })));
}

type ReversalScope = { stockIds: readonly number[]; end: string; asOf?: RecordingCutoff; excludeSources?: SourceExclusion };

/** 在截止时点已冲回的到货，交出流水上记的来源编号和库存品编号。 */
export function undoneArrivals(db: DatabaseSync, q: ReversalScope) {
  const excluded = new Set(q.excludeSources?.origins.includes('reversal') ? q.excludeSources.ids : []);
  const reversals = operationsReads.reversalsThrough(db, { stockIds: q.stockIds, end: q.end, cutoff: q.asOf })
    .filter((row) => !excluded.has(row.sourceId));
  const sources = [...new Set(reversals.map((row) => row.sourceId))];
  const reversed = new Set(flowReads.documentsByIds(db, sources)
    .filter((doc) => doc.kind === 'arrival' && doc.status === flowStatus.reversed)
    .map((doc) => doc.requestedId));
  return reversals.filter((row) => reversed.has(row.sourceId)).map(({ sourceId, itemId }) => ({ sourceId, stockId: itemId }));
}

/**
 * 已撤销（含被更正替代）的到货单编号。给 ids 时只查这几张、只回其中已撤销的（业务单据列表一页、转成本单张用），
 * 不给是全部（成本计算按月要整份）。
 */
export function reversedArrivals(db: DatabaseSync, scope?: { ids: readonly string[] }) {
  if (!scope) return flowReads.reversedArrivalLinks(db).map(({ id }) => id);
  // 底层按编号查时连带回“被这几张替代的原单”，那些不是要问的，筛掉
  const wanted = new Set(scope.ids);
  return flowReads.reversedArrivalLinks(db, scope).map(({ id }) => id).filter((id) => wanted.has(id));
}

/** 到货撤销日期分原单和替代单取。找不到冲回日期时交回 null。 */
export function arrivalReversalDates(db: DatabaseSync, ids: readonly string[]) {
  const links = flowReads.reversedArrivalLinks(db, { ids });
  const docs = links.length ? flowReads.documentsByIds(db, ids) : [];
  const normalized = new Map(docs.map((doc) => [doc.requestedId, doc.id]));
  const requested = new Set(normalized.values());
  const reversed = new Set(links.map(({ id }) => id));
  const own = new Set(ids.filter((id) => {
    const documentId = normalized.get(id);
    return documentId !== undefined && reversed.has(documentId);
  }));
  const replacedLinks = links.filter(({ replacedBy }) => replacedBy !== null && requested.has(replacedBy));
  const dates = operationsReads.latestReversalDates(db, [...new Set([...own, ...replacedLinks.map(({ id }) => id)])]);
  const replaced = new Map<string, string>();
  for (const { id, replacedBy } of replacedLinks) {
    const date = dates.get(id);
    if (replacedBy === null || date === undefined) continue;
    const previous = replaced.get(replacedBy);
    if (previous === undefined || date > previous) replaced.set(replacedBy, date);
  }
  return new Map(ids.map((id) => {
    const documentId = normalized.get(id);
    return [id, {
      own: own.has(id) ? (dates.get(id) ?? null) : null,
      replaced: documentId === undefined ? null : (replaced.get(documentId) ?? null),
    }];
  }));
}
