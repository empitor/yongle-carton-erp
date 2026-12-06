import { rows } from '../../schema/rows.js';
import { z } from 'zod';
import { salesForOperations } from '../../../sales/server/index.js';
import { type Store } from '../../../core/server/index.js';
import { clampPage, count, many, parseStoredJson, storedData } from '../../../core/server/index.js';
import {
  formatStockSize, matchesMovement, movementColumnsSchema, movementSource, type MovementFilters,
  type MovementBaseView, type MovementRevision, stockKind,
} from '../../shared/index.js';
import { quantityString } from '../../../core/shared/index.js';
import { listedStockItem, readStockDocument } from './stock-document.js';

/*
 * 库存流水的查询：列表（筛选、分页、关键词）、计数、汇总、修订记录。只读，写流水在 ledger.ts。
 * 流水类型的 SQL 写法和 modules/operations/shared/movement-filters.ts 的 movementTypeOf 一一对应。
 */

/** 管理员解除采购明细关联前，按明细读取流水原行供修订记录使用。 */
export function movementsOfPurchaseLine(store: Store, purchaseLineId: number) {
  return many(store.db, rows.stock_movements, 'SELECT * FROM stock_movements WHERE purchase_line_id=?', purchaseLineId);
}

const movementJoins =
  ' FROM stock_movements m JOIN stock_items s ON s.id=m.item_id LEFT JOIN purchase_lines pl ON pl.id=m.purchase_line_id LEFT JOIN purchases p ON p.id=pl.purchase_id';
const movementSelect =
  'SELECT m.*,s.name AS itemName,s.kind,s.unit,p.number AS purchaseNumber' + movementJoins;
/** 整行流水：流水本身加上库存品的名称、种类、单位，关联的采购单号、订单号（没有是 null） */
const movementRow = rows.stock_movements.extend({
  itemName: rows.stock_items.shape.name,
  kind: z.enum(stockKind.values),
  unit: rows.stock_items.shape.unit,
  purchaseNumber: z.string().nullable(),
});
type RawMovement = z.output<typeof movementRow>;
type MovementRow = RawMovement & { customerOrderNumber: string | null };
/** 汇总只要的两列：哪个库存品、数量变化 */
const totalRow = rows.stock_movements.pick({ item_id: true, delta_units: true });
/** 筛选和汇总要的几列，movementRowid 用来再取整行 */
const keyRow = totalRow.extend({ movementRowid: z.number(), source_kind: rows.stock_movements.shape.source_kind });
type MovementKey = z.output<typeof keyRow>;
/** 有关键词时，关键词匹配还要看的字段 */
const keywordRow = keyRow.extend({
  ...rows.stock_movements.pick({ action: true, date: true, notes: true, actor_name: true }).shape,
  ...movementRow.pick({ itemName: true, kind: true, purchaseNumber: true }).shape,
  customer_order_id: rows.stock_movements.shape.customer_order_id,
});
const revisionCountRow = z.object({ movement_id: z.string(), n: z.number() });
const revisionRow = rows.stock_movement_revisions
  .pick({ at: true, reason: true })
  .extend({ actorName: z.string(), before: z.string(), after: z.string().nullable() });
/** 流水多于这么多条时，修订次数一次按全表数，不把这么多流水号列出来查 */
const COUNT_ALL_REVISIONS_FROM = 500;

/** 流水列表的顺序：业务日期最新在前，同一天按记录时间、写入顺序最新在前。 */
const movementOrder = ' ORDER BY m.date DESC,m.created_at DESC,m.rowid DESC';
/**
 * 流水类型（m 是流水，s 是库存品），与 modules/operations/shared/movement-filters.ts 的 movementTypeOf 一一对应：
 * 有来源单据的按来源分，生产单再按库存品和方向分；没有来源单据的才按动作分。
 */
const movementTypeSql = `CASE
  WHEN m.source_kind='${movementSource.arrival}' THEN 'purchase'
  WHEN m.source_kind='${movementSource.production}' THEN CASE WHEN s.kind='finished' THEN 'production_output' WHEN m.delta_units<0 THEN 'production_issue' ELSE 'production_return' END
  WHEN m.source_kind='${movementSource.delivery}' THEN 'delivery'
  WHEN m.source_kind='${movementSource.purchaseReturn}' THEN CASE WHEN m.delta_units<0 THEN 'purchase_return' ELSE 'reversal' END
  WHEN m.source_kind='${movementSource.reversal}' THEN 'reversal'
  WHEN m.source_kind='${movementSource.maintenance}' THEN 'maintenance'
  WHEN m.action IN ('in','out','adjust','purchase') THEN m.action
  WHEN m.delta_units<0 THEN 'out'
  ELSE 'in'
END`;
/**
 * 流水筛选中能直接交给 SQL 的条件，判断规则与 matchesMovement 相同；关键词不在这里。
 * inbound / sourceKinds 供只要计数的调用方使用。
 */
const movementWhere = ` WHERE (? IS NULL OR m.item_id=?) AND (? IS NULL OR s.kind=?)
  AND (? IS NULL OR (${movementTypeSql})=?) AND (? IS NULL OR m.date>=?) AND (? IS NULL OR m.date<=?)
  AND (?=0 OR m.delta_units>=0) AND (? IS NULL OR m.source_kind IN (SELECT value FROM json_each(?)))`;
function movementArgs(query: MovementFilters, extra: { inbound?: boolean; sourceKinds?: readonly string[] } = {}) {
  const { itemId, kind, action, start, end } = query;
  const sources = extra.sourceKinds ? JSON.stringify(extra.sourceKinds) : null;
  return [
    itemId || null, itemId || null, kind || null, kind || null, action || null, action || null,
    start || null, start || null, end || null, end || null, Number(!!extra.inbound), sources, sources,
  ];
}

/**
 * 取流水列表的哪一段：offset、limit；withoutItems 是不列的库存品（列表里已知内容读不出来的，
 * 在 SQL 里排除，见 stock-document.ts 的 skippedStockIds）
 */
export type MovementSlice = { offset?: number; limit?: number; withoutItems?: readonly number[] };

/** 流水上显示的库存品规格、材质、楞型 */
type ItemDetail = { itemSpecification: string; material: string; flute: string };
type PresentedRow = { row: MovementRow; detail: ItemDetail };

export class MovementQueries {
  constructor(readonly store: Store) {}
  /** 一笔流水被管理员改写、删除的修订记录，新的在前 */
  movementRevisions(movementId: string): MovementRevision[] {
    const where = (column: string) => 'stock_movement_revisions.' + column + '（流水 ' + movementId + '）';
    return many(
      this.store.db,
      revisionRow,
      'SELECT at,actor_name AS actorName,reason,before_document AS before,after_document AS after FROM stock_movement_revisions WHERE movement_id=? ORDER BY id DESC',
      movementId,
    ).map((r) => ({
      ...r,
      before: parseStoredJson(movementColumnsSchema, r.before, where('before_document')),
      after: r.after ? parseStoredJson(movementColumnsSchema, r.after, where('after_document')) : null,
    }));
  }
  /**
   * 库存品的规格、材质、楞型按库存品各解析一次，同一库存品的流水共用；返回按库存品编号取的函数。
   * 库存品内容读不出来的：只给人看的列表、汇总里（core 的 storedData.skipUnreadable 包住的）取到 null、它的流水不列，别处照常报错
   */
  private itemDetails(itemIds: readonly number[]) {
    const details = new Map<number, ItemDetail | null>();
    if (itemIds.length)
      for (const r of many(
        this.store.db,
        rows.stock_items.pick({ id: true, name: true, document: true }),
        'SELECT id,name,document FROM stock_items WHERE id IN (SELECT value FROM json_each(?))',
        JSON.stringify(itemIds),
      )) {
        const document = storedData.readListed(this.store.db, listedStockItem(r), () => readStockDocument(r.document, r.id));
        details.set(r.id, document && {
          itemSpecification: document.specification || formatStockSize(document),
          material: document.material,
          flute: document.flute,
        });
      }
    return (itemId: number) => {
      const detail = details.get(itemId);
      // 流水和库存品是联表查出来的，库存品一定在
      if (detail === undefined) throw new Error('流水的库存品 ' + itemId + ' 没有读到');
      return detail;
    };
  }
  /** 订单单号按编号批量补齐，库存品资料同批读取；库存品读不出来、列表里跳过的流水不列 */
  private withDetails(found: RawMovement[]): PresentedRow[] {
    const detailOf = this.itemDetails([...new Set(found.map((r) => r.item_id))]);
    return this.withOrderNumbers(found).flatMap((row) => {
      const detail = detailOf(row.item_id);
      return detail ? [{ row, detail }] : [];
    });
  }
  private withOrderNumbers<T extends { customer_order_id: number | null }>(found: T[]) {
    const ids = new Set(found.flatMap((r) => r.customer_order_id === null ? [] : [r.customer_order_id]));
    const numbers = salesForOperations.orderNumbers(this.store, [...ids]);
    return found.map((r) => ({
      ...r,
      customerOrderNumber: r.customer_order_id === null ? null : numbers.get(r.customer_order_id) ?? null,
    }));
  }
  /**
   * 按筛选条件取整行流水，日期、库存品、类型、动作在 SQL 里筛；关键词要用库存品规格等派生字段，
   * 仍按 matchesMovement 匹配。没有关键词时分页也在 SQL 里做。
   */
  private movementRows(query: MovementFilters, page?: MovementSlice) {
    const offset = page?.offset ?? 0,
      limit = page?.limit,
      paged = !query.q && limit !== undefined;
    const found = many(
      this.store.db,
      movementRow,
      `${movementSelect}${movementWhere} AND m.item_id NOT IN (SELECT value FROM json_each(?))${movementOrder} LIMIT ? OFFSET ?`,
      ...movementArgs(query), JSON.stringify(page?.withoutItems ?? []), paged ? limit : -1, paged ? offset : 0,
    );
    const matched = this.withDetails(found).filter(({ row, detail }) => !query.q || matchesMovement({ ...row, ...detail }, query));
    if (paged) return matched;
    return limit === undefined ? matched.slice(offset) : matched.slice(offset, offset + limit);
  }
  /**
   * 符合条件的流水只取筛选和汇总要用的列（不组装整行），顺序与列表相同（最新在前）。
   * 有关键词时取关键词匹配要看的字段，按 matchesMovement 匹配。
   */
  private movementKeys(query: MovementFilters): MovementKey[] {
    const params = movementArgs(query);
    const keys = 'SELECT m.rowid AS movementRowid,m.item_id,m.delta_units,m.source_kind';
    if (!query.q)
      return many(this.store.db, keyRow, keys + ' FROM stock_movements m JOIN stock_items s ON s.id=m.item_id' + movementWhere + movementOrder, ...params);
    const found = many(
      this.store.db,
      keywordRow,
      keys + ',m.action,m.date,m.notes,m.actor_name,m.customer_order_id,s.name AS itemName,s.kind,p.number AS purchaseNumber' + movementJoins + movementWhere + movementOrder,
      ...params,
    );
    const detailOf = this.itemDetails([...new Set(found.map((r) => r.item_id))]);
    return this.withOrderNumbers(found).filter((r) => {
      const detail = detailOf(r.item_id);
      return !!detail && matchesMovement({ ...r, ...detail }, query);
    });
  }
  /** 按 rowid 取整行流水，顺序与列表相同。 */
  private movementsByRowid(rowids: readonly number[]) {
    if (!rowids.length) return [];
    const found = many(this.store.db, movementRow, movementSelect + ' WHERE m.rowid IN (SELECT value FROM json_each(?))' + movementOrder, JSON.stringify(rowids));
    return this.presentMovements(this.withDetails(found));
  }
  /** 这些流水各被改写过几次；流水多时一次数全部修订记录 */
  private revisionCounts(movementIds: string[]) {
    const counted =
      movementIds.length > COUNT_ALL_REVISIONS_FROM
        ? many(this.store.db, revisionCountRow, 'SELECT movement_id,COUNT(*) AS n FROM stock_movement_revisions GROUP BY movement_id')
        : many(
            this.store.db,
            revisionCountRow,
            'SELECT movement_id,COUNT(*) AS n FROM stock_movement_revisions WHERE movement_id IN (SELECT value FROM json_each(?)) GROUP BY movement_id',
            JSON.stringify(movementIds),
          );
    return new Map(counted.map((r) => [r.movement_id, r.n]));
  }
  /** 补上修订次数和数量文字；修订次数只为这些流水查询。StockViews 按登记的单据事实补来源单号。 */
  private presentMovements(found: PresentedRow[]): MovementBaseView[] {
    const revisions = this.revisionCounts(found.map(({ row }) => row.id));
    return found.map(({ row, detail }) => {
      return {
        ...row,
        revisionCount: revisions.get(row.id) || 0,
        ...detail,
        delta: quantityString(Math.abs(row.delta_units)),
        direction: row.delta_units < 0 ? '-' : '+',
        before: quantityString(row.before_units),
        after: quantityString(row.after_units),
      };
    });
  }
  /**
   * 库存流水列表（业务日期最新在前，同一天按记录时间）。page 只取其中一段，只组装这一段。
   * 结果与读出全部流水后按 matchesMovement 筛选、再截取的相同。page.withoutItems 的库存品的流水不算在内。
   */
  movements(query: MovementFilters = {}, page?: MovementSlice) {
    if (query.q && page?.limit !== undefined) {
      const offset = page.offset ?? 0,
        without = new Set(page.withoutItems);
      const keys = this.movementKeys(query).filter((r) => !without.has(r.item_id));
      return this.movementsByRowid(keys.slice(offset, offset + page.limit).map((r) => r.movementRowid));
    }
    return this.presentMovements(this.movementRows(query, page));
  }
  /**
   * 带汇总的一页流水：全部符合条件的流水只取库存品和数量变化（汇总用），整行只组装这一页。
   * 页码超出范围时落到最后一页，与 pageRows 相同。
   */
  movementPage(query: MovementFilters, page: number, pageSize: number) {
    const keys = query.q ? this.movementKeys(query) : null,
      totals = keys ?? this.movementTotals(query);
    const current = clampPage(page, pageSize, totals.length),
      offset = (current - 1) * pageSize;
    return {
      totals,
      page: current,
      rows: keys
        ? this.movementsByRowid(keys.slice(offset, offset + pageSize).map((r) => r.movementRowid))
        : this.movements(query, { offset, limit: pageSize }),
    };
  }
  /**
   * 符合条件的流水条数，与 movements(query).length 相同。
   * inbound：只算数量不为负（“+”方向）的；sourceKinds：只算这些来源。
   */
  movementCount(query: MovementFilters = {}, extra: { inbound?: boolean; sourceKinds?: readonly string[] } = {}) {
    if (query.q)
      return this.movementKeys(query).filter(
        (row) => (!extra.inbound || row.delta_units >= 0) && (!extra.sourceKinds || extra.sourceKinds.includes(row.source_kind)),
      ).length;
    const params = movementArgs(query, extra);
    return count(this.store.db, 'SELECT COUNT(*) FROM stock_movements m JOIN stock_items s ON s.id=m.item_id' + movementWhere, ...params);
  }
  /** 符合条件的全部流水的库存品和数量变化，只用于汇总统计（不保证顺序）。 */
  movementTotals(query: MovementFilters = {}): z.output<typeof totalRow>[] {
    if (query.q) return this.movementKeys(query);
    const params = movementArgs(query);
    return many(this.store.db, totalRow, 'SELECT m.item_id,m.delta_units FROM stock_movements m JOIN stock_items s ON s.id=m.item_id' + movementWhere, ...params);
  }
  /** 有符合条件流水的库存品编号。 */
  movementItemIds(query: MovementFilters = {}) {
    if (query.q) return new Set(this.movementKeys(query).map((row) => row.item_id));
    const params = movementArgs(query);
    return new Set(
      many(this.store.db, totalRow.pick({ item_id: true }), 'SELECT DISTINCT m.item_id FROM stock_movements m JOIN stock_items s ON s.id=m.item_id' + movementWhere, ...params).map(
        (r) => r.item_id,
      ),
    );
  }
}
