import type { DatabaseSync } from 'node:sqlite';
import { movementSource, stockKind } from '../../operations/shared/index.js';
import { StoredDataError } from '../../core/server/index.js';
import { operationsReads } from '../../operations/server/index.js';
import { customersOf } from './orders.js';

type MovementRow = ReturnType<typeof operationsReads.movements>[number];
const stockKinds = { raw: 'raw', finished: 'finished' } as const;
export const kinds = () => ({ ...stockKinds });
type StockKind = (typeof stockKinds)[keyof typeof stockKinds];
const operationsKinds = {
  [stockKinds.raw]: stockKind.raw,
  [stockKinds.finished]: stockKind.finished,
} as const satisfies Record<StockKind, MovementRow['kind']>;
const financeKinds = {
  [operationsKinds.raw]: stockKinds.raw,
  [operationsKinds.finished]: stockKinds.finished,
} satisfies Record<MovementRow['kind'], StockKind>;

/** 库存种类映射到财务口径，单位仍用实存值核对成本输入。 */
export const stockIdentity = ({ kind, unit }: Pick<MovementRow, 'kind' | 'unit'>) => ({ kind: financeKinds[kind], unit });

type StockOrigin = keyof typeof movementSource;
type MovementCode = (typeof movementSource)[StockOrigin];
const origins = new Map<string, StockOrigin>(Object.entries({
  [movementSource.manual]: 'manual',
  [movementSource.arrival]: 'arrival',
  [movementSource.production]: 'production',
  [movementSource.delivery]: 'delivery',
  [movementSource.reversal]: 'reversal',
  [movementSource.purchaseReturn]: 'purchaseReturn',
  [movementSource.maintenance]: 'maintenance',
} satisfies Record<MovementCode, StockOrigin>));

function originOf(row: { id: string; source_kind: string }) {
  const origin = origins.get(row.source_kind);
  if (!origin) throw new StoredDataError(`库存流水 ${row.id} 的来源种类无法用于财务取数：${row.source_kind}`);
  return origin;
}

export type RecordingCutoff = NonNullable<Parameters<typeof operationsReads.movements>[1]['cutoff']>;
export type SourceExclusion = { origins: readonly StockOrigin[]; ids: readonly string[] };

export function sourceExclusion(exclusion?: SourceExclusion) {
  return exclusion && { kinds: exclusion.origins.map((origin) => movementSource[origin]), ids: exclusion.ids };
}

type MovementScope = {
  dates: { from: string; to: string } | { before: string };
  after?: RecordingCutoff;
  asOf?: RecordingCutoff;
  extraIds?: readonly string[];
  excludeSources?: SourceExclusion;
  exclude?: readonly { origin: StockOrigin; sign?: 'in' | 'out'; stockKind?: StockKind }[];
};

export function movements(db: DatabaseSync, q: MovementScope) {
  const dates = 'before' in q.dates ? { before: q.dates.before } : { dateRange: q.dates };
  const exclude = q.exclude?.map(({ origin, sign, stockKind }) => ({
    origin: movementSource[origin], sign, stockKind: stockKind === undefined ? undefined : operationsKinds[stockKind],
  }));
  const rows = operationsReads.movements(db, {
    ...dates, after: q.after, cutoff: q.asOf, extraIds: q.extraIds, excludeSources: sourceExclusion(q.excludeSources), exclude,
  });
  return withCustomers(db, rows);
}

/** 采购库存只给订单编号，客户由订单主人一批补齐。 */
export function withCustomers(db: DatabaseSync, rows: readonly MovementRow[]) {
  const customers = customersOf(db, rows.map((r) => r.customer_order_id));
  return rows.map((row) => ({
    id: row.id,
    stockId: row.item_id,
    quantity: row.delta_units,
    origin: originOf(row),
    sourceId: row.source_id,
    date: row.date,
    orderId: row.customer_order_id,
    customerId: row.customer_order_id === null ? null : (customers.get(row.customer_order_id) ?? null),
    productId: row.product_id,
    name: row.stock_name,
    ...stockIdentity(row),
    notes: row.notes,
  }));
}

/** 成本试算窗口继续使用原来的来源编码。 */
export function previewMovement({ id, date, name, unit, quantity, origin }: ReturnType<typeof movements>[number]) {
  return { id, date, name, unit, quantity, source_kind: movementSource[origin] };
}

export const adjustIds = operationsReads.adjustmentIdsThrough;
export const maxRowid = operationsReads.maxMovementRowid;
