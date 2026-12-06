import { rows } from '../schema/rows.js';
import { flowEntity, isFlowKind } from '../shared/index.js';
import { z } from 'zod';
import { dailyQuerySchema, flowDocNames, type ArrivalDaily as ArrivalDailyOf, type DailyResult, type DayCount, type DeliveryDaily as DeliveryDailyOf, type FlowDocView, type WarehouseDailyResult } from '../shared/index.js';
import { operationsSharedForFlow } from '../../operations/shared/index.js';
import { type Store } from '../../core/server/index.js';
import { count, many, notFound, one } from '../../core/server/index.js';
import { arrivalRecords } from './rules/arrivals.js';
import { deliveryRecords } from './delivery/daily-deliveries.js';
import { referencingDocuments } from './documents/document-lookups.js';
import { FlowService } from './rules/service.js';
import type { operationsForFlow } from '../../operations/server/index.js';

/*
 * 仓库台账（到货、送货、生产任务按日期看）：同一批次按身份合并；计划日与真实完成日分别归属，未计划的实物流转也保留。
 * 查询参数的规则在 modules/flow/shared/flow-requests.ts（GET /flow/daily 和助手共用），回答的结构在 modules/flow/shared/flow-views.ts。
 */

type DailyQuery = z.output<typeof dailyQuerySchema>;
/** 按日期记账的两种单据（生产任务只按计划日列） */
type Ledger = 'arrival' | 'delivery';

/** “最近”要看的表头：日期和还要不要处理（待入库、待送货、送货中） */
type DailyHead = {
  plannedDate: string | null;
  actualDate: string | null;
  pending: boolean;
  date: string;
  /** 送货单已出库、还没确认送达（送货中）。 */
  inTransit?: boolean;
  /** 对应的业务单据，按主键组装完整记录时用。 */
  flowId: number;
};
/**
 * flowIds：按主键只组装这几张单据，不给是全部（到货、送货同一个意思）；
 * includeArchived：点开一张时、今日页算本月发货时连已归档的也读（列表不带）
 */
type DailySelection = { flowIds?: readonly number[]; includeArchived?: boolean };
type MovementRow = ReturnType<typeof operationsForFlow.sourceMovements>[number];
type ArrivalDaily = ArrivalDailyOf<MovementRow>;
type DeliveryDaily = DeliveryDailyOf<MovementRow>;
/** 台账查询按种类的结果 */
type DailyResults = WarehouseDailyResult<MovementRow>;

/** 台账里的到货单：到货记录加上台账的日期和状态（到货没有计划日，到货安排在订货单上） */
function arrivalLedger(store: Store, selection?: DailySelection): ArrivalDaily[] {
  return arrivalRecords(new FlowService(store), { includeInactive: true }, selection).map((r) => ({
    ...r,
    actualDate: r.status === 'confirmed' ? r.date : null,
    plannedDate: null,
    completed: r.effective,
    cancelled: !r.effective && r.status !== 'draft',
    pending: r.status === 'draft',
    flowId: r.flowId,
  }));
}

/** 归档标记里这种单据的编号（JSON 数组，SQL 里 NOT IN json_each 排除） */
const archivedOf = (store: Store, kind: Ledger) => JSON.stringify([...store.archivedIds(flowEntity(kind))]);
/** 算数的单据：待核对、已确认的；取消、冲销的不算（建表的状态只有这四种） */
const counted = "status IN ('draft','confirmed')";
/**
 * 日历每天的计划、实际完成、待执行和合计，不含已归档的，按日期排。在 SQL 里分组，不读表头：
 * 计划日那份算计划、合计，待核对的另算待执行；取消、冲销的不算，但它的计划日照样占一格（全是 0）。
 * 实际完成那份按已确认单据的单据日期算完成，和计划日不是同一天的再算一次合计。到货单没有计划日，只有实际完成那份。
 */
const countsSql = `SELECT date,SUM(planned) AS planned,SUM(completed) AS completed,SUM(pending) AS pending,SUM(total) AS total FROM (
    SELECT planned_date AS date,${counted} AS planned,0 AS completed,status='draft' AS pending,${counted} AS total
      FROM flow_documents WHERE kind=? AND planned_date IS NOT NULL AND id NOT IN (SELECT value FROM json_each(?))
    UNION ALL SELECT date,0,1,0,date IS NOT planned_date
      FROM flow_documents WHERE kind=? AND status='confirmed' AND id NOT IN (SELECT value FROM json_each(?))
  ) GROUP BY date ORDER BY date`;
const countRow = rows.flow_documents.pick({ date: true }).extend({ planned: z.number(), completed: z.number(), pending: z.number(), total: z.number() });
/** 某天要列出的单据：计划在这天、实际在这天（已确认的单据日期），或没排计划、还没核对的登记在这天；三段各走索引 */
const onDaySql = `SELECT id FROM flow_documents WHERE kind=? AND planned_date=?
  UNION SELECT id FROM flow_documents WHERE kind=? AND status='confirmed' AND date=?
  UNION SELECT id FROM flow_documents WHERE kind=? AND status='draft' AND date=? AND planned_date IS NULL`;
const idRow = rows.flow_documents.pick({ id: true });
/** 按天看的日历部分：这天的合计和每天的计数 */
const calendarOf = (counts: Map<string, DayCount>, date: string) => {
  const c = counts.get(date);
  return {
    summary: { planned: c?.planned || 0, completed: c?.completed || 0, pending: c?.pending || 0 },
    counts: Object.fromEntries(counts),
  };
};
const statusRow = rows.flow_documents.pick({ id: true, date: true, status: true });

export class WarehouseDaily {
  constructor(readonly store: Store) {}
  records(kind: 'arrival', workbenchDate?: string, selection?: DailySelection): ArrivalDaily[];
  records(kind: 'delivery', workbenchDate?: string, selection?: DailySelection): DeliveryDaily[];
  records(kind: 'task'): FlowDocView<'task'>[];
  records(kind: Ledger, workbenchDate?: string, selection?: DailySelection): (ArrivalDaily | DeliveryDaily)[];
  records(kind: DailyQuery['kind'], workbenchDate?: string, selection?: DailySelection): (ArrivalDaily | DeliveryDaily | FlowDocView<'task'>)[];
  records(kind: DailyQuery['kind'], workbenchDate?: string, selection?: DailySelection): (ArrivalDaily | DeliveryDaily | FlowDocView<'task'>)[] {
    switch (kind) {
      case 'arrival':
        return arrivalLedger(this.store, selection);
      case 'task':
        return new FlowService(this.store).list('task');
      case 'delivery':
        return deliveryRecords(this.store, workbenchDate, selection?.flowIds, selection?.includeArchived);
    }
  }
  /** 还没核对的（待入库、待送货）有几张，不分日期、不含已归档的（助手的今日概览） */
  pendingCount(kind: Ledger) {
    return count(
      this.store.db,
      "SELECT COUNT(*) FROM flow_documents WHERE kind=? AND status='draft' AND id NOT IN (SELECT value FROM json_each(?))",
      kind,
      archivedOf(this.store, kind),
    );
  }
  get(raw: unknown): DailyResults {
    const q = dailyQuerySchema.parse(raw);
    switch (q.kind) {
      case 'task':
        return { kind: q.kind, date: q.date, records: this.tasksOn(q.date, q.scope) };
      // 点开一张（doc）：只组装这一张，已归档的也读
      case 'arrival':
        if (q.doc) return { kind: q.kind, date: q.date, records: this.records('arrival', undefined, this.single(q.kind, q.doc)) };
        return this.ledger(q.kind, q, () => this.records('arrival'), (flowIds) => this.records('arrival', undefined, { flowIds }));
      case 'delivery':
        if (q.doc) return { kind: q.kind, date: q.date, records: this.records('delivery', undefined, this.single(q.kind, q.doc)) };
        return this.ledger(q.kind, q, () => this.records('delivery'), (flowIds) => this.records('delivery', undefined, { flowIds }));
    }
  }
  /**
   * “最近”要看的表头：只读日期、状态和单据表上的镜像列（计划日、送达日），不解析单据内容，
   * 不组装明细、采购和流水；不含已归档的。
   */
  private heads(kind: Ledger): DailyHead[] {
    const db = this.store.db,
      archived = this.store.archivedIds(flowEntity(kind));
    if (kind === 'delivery')
      return many(
        db,
        statusRow.extend({ planned_date: z.string(), delivered_at: rows.flow_documents.shape.delivered_at }),
        "SELECT id,date,status,planned_date,delivered_at FROM flow_documents WHERE kind='delivery' ORDER BY date DESC,id DESC",
      )
        .filter((r) => !archived.has(r.id))
        .map((r) => ({
          flowId: r.id,
          plannedDate: r.planned_date,
          actualDate: r.status === 'confirmed' ? r.date : null,
          pending: r.status === 'draft',
          // 确认就是出库（确认时一定写出库时间），所以已确认、还没有送达日的就是送货中
          inTransit: r.status === 'confirmed' && !r.delivered_at,
          date: r.date,
        }));
    return many(db, statusRow, "SELECT id,date,status FROM flow_documents WHERE kind='arrival' ORDER BY id DESC")
      .filter((d) => !archived.has(d.id))
      .map((d) => ({
        flowId: d.id,
        plannedDate: null,
        actualDate: d.status === 'confirmed' ? d.date : null,
        pending: d.status === 'draft',
        date: d.date,
      }));
  }
  /** 日历每天的计数（countsSql），按日期 */
  private counts(kind: Ledger): Map<string, DayCount> {
    const archived = archivedOf(this.store, kind);
    return new Map(many(this.store.db, countRow, countsSql, kind, archived, kind, archived).map(({ date, ...c }) => [date, c]));
  }
  /** 这天要列出的单据编号（onDaySql）；已归档的由组装记录时去掉 */
  private idsOn(kind: Ledger, date: string) {
    return many(this.store.db, idRow, onDaySql, kind, date, kind, date, kind, date).map((r) => r.id);
  }
  /** 点开一张（doc）：按主键认这张单据，编号不存在、不是这种单据报 404 说清楚；只组装它，已归档的也读 */
  private single(kind: Ledger, id: number): DailySelection {
    const row = one(this.store.db, rows.flow_documents.pick({ kind: true }), 'SELECT kind FROM flow_documents WHERE id=?', id);
    if (!row) notFound('没有编号 ' + id + ' 的单据，可能已经删掉了。');
    if (row.kind !== kind)
      notFound('编号 ' + id + ' 的单据' + (isFlowKind(row.kind) ? '是' + flowDocNames[row.kind] : '') + '，不是' + flowDocNames[kind] + '。');
    return { flowIds: [id], includeArchived: true };
  }
  /** 今日页的生产任务：挂在这些订单上的（flow_refs.order_id），和计划在这天的；不含已归档的，按主键组装 */
  tasksFor(date: string, orderIds: readonly number[]) {
    const ids = new Set([...referencingDocuments(this.store, 'task', 'order_id', orderIds), ...this.plannedTaskIds(date)]);
    return new FlowService(this.store).list('task', false, undefined, [...ids]);
  }
  /** 计划在这天的生产任务：按计划日列（有索引）圈出编号，再按主键组装；all 是读全部再筛 */
  private tasksOn(date: string, scope: DailyQuery['scope']) {
    const flow = new FlowService(this.store);
    if (scope === 'all') return flow.list('task').filter((r) => r.plannedDate === date);
    return flow.list('task', false, undefined, this.plannedTaskIds(date));
  }
  /** 计划在这天的生产任务编号（按计划日列，有索引） */
  private plannedTaskIds(date: string) {
    return many(this.store.db, idRow, "SELECT id FROM flow_documents WHERE kind='task' AND planned_date=?", date).map((r) => r.id);
  }
  /**
   * 到货、送货按日期看。recent：还要处理的不管多早都带上，其余按实际日、计划日或单据日期，在最近 days 天里的才带；
   * 日历计数在 SQL 里分组；按天看按日期圈出当天的编号，只组装这几张；all 读全部完整记录。
   */
  private ledger<K extends Ledger, R>(
    kind: K,
    q: Pick<DailyQuery, 'date' | 'scope' | 'days'>,
    all: () => R[],
    of: (flowIds: readonly number[]) => R[],
  ): DailyResult<K, R> {
    const { date, scope, days } = q;
    if (scope === 'recent') {
      const from = operationsSharedForFlow.shiftDate(date, -days);
      const heads = this.heads(kind);
      const recent = (h: DailyHead) =>
        h.pending || h.inTransit || [h.actualDate, h.plannedDate, h.date].some((d) => typeof d === 'string' && d >= from);
      return { kind, date, scope, days, from, records: of(heads.filter(recent).map((h) => h.flowId)), total: heads.length };
    }
    const calendar = calendarOf(this.counts(kind), date);
    return { kind, date, ...calendar, records: scope === 'all' ? all() : of(this.idsOn(kind, date)) };
  }
}
