import { rows } from '../../schema/rows.js';
import { z } from 'zod';
import { clampPage, count, many, type Store } from '../../../core/server/index.js';
import { operationsForFlow } from '../../../operations/server/index.js';
import { flowEntity, flowKinds, flowLists, flowStatus, type FlowDocView, type FlowKind } from '../../shared/index.js';
import { shipTimeReadable } from '../../shared/flow-document.js';
import { draftIds, listOrder, readableDocumentIds, skippedDocumentIds } from './read.js';

/*
 * 单据列表（GET /flow）的读法：先圈候选编号、再按编号组装视图（read.ts 的 list），只看没办完的、已归档的、按日期范围筛的不整类组装；
 * 圈出来的只多不漏，列表规则（modules/flow/shared/flow-list.ts）再按组装好的视图逐条筛。不搜索、不按状态筛的一页在 SQL 里数、取编号（pageIds），
 * 到货、送货页“已归档”档不搜索、不按采购单筛的一页按每张的几项筛排、取编号（warehouseArchivedPage），都只组装这一页。
 * 另有这一档的张数、没做完的生产任务计数、到货行补采购单。只读，不写库。
 */

const idRow = rows.flow_documents.pick({ id: true });
const pagedRow = rows.flow_documents.pick({ id: true, date: true });
const openTaskRow = rows.flow_task_progress.pick({ task_id: true });

/**
 * 还没办完的单据编号：还没核对的（kind 不给是全部种类），加上已入库的完工合格数还不到计划数的已下达生产任务。
 * 生产任务按完工进度缓存（flow_task_progress，task-progress.ts；和任务视图的完工进度同一个口径）没做完的部分索引圈，
 * 不读完工单。CROSS JOIN 让缓存打头（只读没做完的那些），不然 SQLite 会先扫单据表。
 */
export function openIds(store: Store, kind?: FlowKind) {
  const drafts = draftIds(store, kind);
  if (kind && kind !== 'task') return drafts;
  const tasks = many(
    store.db,
    openTaskRow,
    'SELECT p.task_id FROM flow_task_progress p CROSS JOIN flow_documents d ON d.id=p.task_id WHERE p.completed_units<p.planned_units AND d.status=?',
    flowStatus.confirmed,
  );
  return [...drafts, ...tasks.map((t) => t.task_id)];
}

/**
 * 没归档、没做完的生产任务有几张（active），其中计划在 date 这天的有几张（planned）：助手的今日概览用。
 * 按 openIds 圈（和任务视图的完工进度同一个口径），计划日看 planned_date 列，不组装视图。
 */
export function openTaskCounts(store: Store, date: string) {
  const open = openIds(store, 'task'),
    archived = store.archivedAmong(flowEntity('task'), open),
    live = open.filter((id) => !archived.has(id));
  return {
    active: live.length,
    planned: count(store.db, 'SELECT COUNT(*) FROM flow_documents WHERE planned_date=? AND id IN (SELECT value FROM json_each(?))', date, JSON.stringify(live)),
  };
}

/** 只给了一头的日期范围，另一头放到最早、最晚（日期都是 YYYY-MM-DD，按文字比） */
const EARLIEST = '0000-00-00',
  LATEST = '9999-12-31';

/**
 * 日期在 from～to 里的单据编号（只给了一头的只比那一头）：生产任务、送货单按计划日，别的按单据日期，
 * 和单据页的日期筛选（modules/flow/shared/flow-list.ts）同一个口径。生产任务、送货单的计划日就是 planned_date 列（建表时约束必有、和单据里的一致）。
 */
export function datedIds(store: Store, kind: FlowKind | undefined, from?: string, to?: string) {
  const low = from ?? EARLIEST,
    high = to ?? LATEST;
  const found =
    kind === undefined
      ? many(store.db, idRow, "SELECT id FROM flow_documents WHERE CASE WHEN kind IN ('task','delivery') THEN planned_date ELSE date END BETWEEN ? AND ?", low, high)
      : kind === 'task' || kind === 'delivery'
        ? many(store.db, idRow, 'SELECT id FROM flow_documents WHERE kind=? AND planned_date BETWEEN ? AND ?', kind, low, high)
        : many(store.db, idRow, 'SELECT id FROM flow_documents WHERE kind=? AND date BETWEEN ? AND ?', kind, low, high);
  return found.map((r) => r.id);
}

/** 单据列表的一档：archived 已归档的、live 没归档的、every 连已归档的全部 */
export type ListTab = 'archived' | 'live' | 'every';

/** 列表看的单据种类：给了是这一种，不给是全部种类 */
export const kindsOf = (kind: FlowKind | undefined): readonly FlowKind[] => (kind ? [kind] : flowKinds);

/** 这一种单据（kind 不给是全部种类）里已归档的编号 */
export const archivedFlowIds = (store: Store, kind: FlowKind | undefined) =>
  kindsOf(kind).flatMap((one) => [...store.archivedIds(flowEntity(one))]);

/**
 * 按档筛：归档标记是核心的表，这里不连它，用这几种单据的归档编号（archivedFlowIds）。整句开头物化一次（archived），每段都用它；
 * 条件 IN_TAB 的两个参数：every 第一个给 1（不看归档）；archived 第二个给 1（只要在里面的）、live 给 0（只要不在的）。
 * 写成 +id，不让 SQLite 从归档编号出发再排。
 * 已知内容读不出来的单据（read.ts 的 skippedDocumentIds，列表组装时略过的）同样物化一次（unreadable），哪一档都不算、不取，
 * 总数扣掉它、这一页也不给它占位置；这一页又碰上新的由调用方整页重查（core 的 storedData.readablePage）。
 */
const TAB_SETS =
  'WITH archived(id) AS MATERIALIZED (SELECT value FROM json_each(?)), unreadable(id) AS MATERIALIZED (SELECT value FROM json_each(?)) ';
const IN_TAB = ' AND (? OR (+id IN archived)=?) AND +id NOT IN unreadable';
type TabFilter = { archived: string; unreadable: string; every: number; wanted: number };
function tabFilter(store: Store, kind: FlowKind | undefined, tab: ListTab): TabFilter {
  return {
    archived: JSON.stringify(tab === 'every' ? [] : archivedFlowIds(store, kind)),
    unreadable: JSON.stringify(skippedDocumentIds(store)),
    every: tab === 'every' ? 1 : 0,
    wanted: tab === 'archived' ? 1 : 0,
  };
}

/** 一档单据怎么数、怎么按列表顺序（read.ts 的 listOrder：日期新的在上，同一天编号大的在上）取第 offset 起 limit 张的编号 */
type Pager = { count(): number; page(limit: number, offset: number): number[] };

/**
 * 整一档（没另圈）：每种单据、每个状态一段，(kind,status,date) 索引里每段本来就是列表顺序，归并起来取这一页，
 * 不把整档排一遍。状态按建表枚举（flowStatus）分段。
 */
function tabPager(store: Store, kind: FlowKind | undefined, f: TabFilter): Pager {
  const kinds = kindsOf(kind),
    segments: (string | number)[][] = kinds.flatMap((one) => Object.values(flowStatus).map((status) => [one, status, f.every, f.wanted]));
  return {
    count: () =>
      count(store.db, TAB_SETS + 'SELECT COUNT(*) FROM flow_documents WHERE kind IN (SELECT value FROM json_each(?))' + IN_TAB,
        f.archived, f.unreadable, JSON.stringify(kinds), f.every, f.wanted),
    page: (limit, offset) =>
      many(store.db, pagedRow,
        `${TAB_SETS}${segments.map(() => 'SELECT id,date FROM flow_documents WHERE kind=? AND status=?' + IN_TAB).join(' UNION ALL ')}${listOrder} LIMIT ? OFFSET ?`,
        f.archived, f.unreadable, ...segments.flatMap((s) => s), limit, offset).map((r) => r.id),
  };
}

/**
 * 从圈好的编号出发：按主键找到这些单据再排，只排这些。不按状态分段：编号多时 SQLite 会每段各从编号出发、各排一遍。
 * 种类写成 +kind，不让它走 (kind,…) 索引（不然 SQLite 可能改成扫这一种的整段索引再逐个比编号）。
 */
function listedPager(store: Store, kind: FlowKind | undefined, f: TabFilter, ids: readonly number[]): Pager {
  const listed = ' FROM flow_documents WHERE id IN (SELECT value FROM json_each(?)) AND +kind IN (SELECT value FROM json_each(?))' + IN_TAB,
    args = [f.archived, f.unreadable, JSON.stringify(ids), JSON.stringify(kindsOf(kind)), f.every, f.wanted];
  return {
    count: () => count(store.db, TAB_SETS + 'SELECT COUNT(*)' + listed, ...args),
    page: (limit, offset) => many(store.db, pagedRow, TAB_SETS + 'SELECT id,date' + listed + listOrder + ' LIMIT ? OFFSET ?', ...args, limit, offset).map((r) => r.id),
  };
}

/**
 * 单据列表这一档在筛选之前有几张（列表回答的 totalRecords）。
 * 待处理那一档的张数由调用方按组装好的没办完的单据数（不另读）。kind 不给是全部种类。
 */
export const tabCount = (store: Store, kind: FlowKind | undefined, tab: ListTab) => tabPager(store, kind, tabFilter(store, kind, tab)).count();

/**
 * 单据列表一档里第几页的编号、筛出多少张、这一档没筛之前几张（total）和实际页码（页码超出落到最后一页），不组装视图：
 * 不搜索、不按状态筛、不另排序时用，这时筛出来的就是圈出来的。候选编号（按待核对、日期圈的；不给是整档）在这一档里数、取页。
 */
export function pageIds(
  store: Store, kind: FlowKind | undefined, tab: ListTab, candidates: readonly number[] | undefined,
  paging: { page: number; pageSize: number },
) {
  const f = tabFilter(store, kind, tab),
    whole = tabPager(store, kind, f),
    picked = candidates ? listedPager(store, kind, f, candidates) : whole,
    filtered = picked.count(),
    page = clampPage(paging.page, paging.pageSize, filtered);
  const ids = picked.page(paging.pageSize, (page - 1) * paging.pageSize);
  return { ids, filtered, total: candidates ? whole.count() : filtered, page, pageSize: paging.pageSize };
}

type WarehouseKind = 'arrival' | 'delivery';
/** 到货、送货页“已归档”档在这里筛的条件：往来单位、状态叫法、日期范围（搜索、按采购单筛要整张单据，不在这里） */
export type WarehouseKeyFilter = { party: string; status: string; from: string; to: string };
/**
 * 到货、送货页的规则（shared/flow-list.ts 的 warehouseRows）筛、排要看的几项：状态、日期、计划日、送达、更正关系是列
 * （镜像列由建表的 CHECK 保证和单据里一样），出库时间和往来单位从单据里取这几个字段，不组装视图。
 * 单据内容是 JSON 文字，取字段要整段解析，九千多张要二三十毫秒，所以只在用得着时取：出库时间只有送货单有
 * （到货单的内容结构里没有这一项，shared/flow-document.ts），往来单位只在按往来单位筛（?1 给 1）时取。
 */
const warehouseKeysSql =
  "SELECT id,date,status,planned_date,delivered_at,replaced_by,CASE WHEN kind='delivery' THEN json_extract(document,'$.shippedAt') END AS shippedAt," +
  "CASE WHEN ?1 THEN json_extract(document,'$.supplierId') END AS supplierId,CASE WHEN ?1 THEN json_extract(document,'$.supplierName') END AS supplierName," +
  "CASE WHEN ?1 THEN json_extract(document,'$.customerId') END AS customerId,CASE WHEN ?1 THEN json_extract(document,'$.customerName') END AS customerName" +
  ' FROM flow_documents WHERE id IN (SELECT value FROM json_each(?2)) AND kind=?3 AND id NOT IN (SELECT value FROM json_each(?4))' + listOrder;
/** 从单据里取的一项：写坏了的可能是任意 JSON 值（json_extract 回文字或数），先照收，下面按结构核对 */
const extracted = z.union([z.string(), z.number()]).nullable();
const warehouseKeyRow = rows.flow_documents
  .pick({ id: true, date: true, status: true, planned_date: true, delivered_at: true, replaced_by: true })
  .extend({ shippedAt: extracted, supplierId: extracted, supplierName: extracted, customerId: extracted, customerName: extracted });
/** 取的几项合单据结构（shared/flow-document.ts）的样子：出库时间换算得出日期，往来单位编号是整数、名称是文字 */
const warehouseKeys = z.object({
  shippedAt: z.string().refine(shipTimeReadable).nullable(),
  supplierId: z.number().int().nullable(),
  supplierName: z.string().nullable(),
  customerId: z.number().int().nullable(),
  customerName: z.string().nullable(),
});

/**
 * 到货、送货页“已归档”档的一页（不搜索、不按采购单筛时）：这一档每张只读筛、排要的几项，交给同一份规则筛、排，取这一页的编号，
 * 只组装这一页。读出来按列表顺序（listOrder），规则排不出先后的照这个顺序，和整档组装再排的一样；单据里没有的项，列上是 null、
 * 视图里是 undefined，规则只看有没有，两样一样。回的形状同 pageIds，total 是这一档的张数。
 * 已知内容读不出来的（skippedDocumentIds）不算、不取，同 pageIds。
 */
export function warehouseArchivedPage(
  store: Store, kind: WarehouseKind, filter: WarehouseKeyFilter, paging: { page: number; pageSize: number },
) {
  const archived = JSON.stringify(archivedFlowIds(store, kind)),
    unreadable = JSON.stringify(skippedDocumentIds(store));
  const found = many(store.db, warehouseKeyRow, warehouseKeysSql, filter.party ? 1 : 0, archived, kind, unreadable).map((r) => ({
    r, k: warehouseKeys.safeParse(r),
  }));
  // 取的几项不合结构的（出库时间写坏了、换算不出日期这类）整张按内容读一遍：读不出来，略过、待记出错记录
  // （read.ts 的 readableDocumentIds；读得出来的单据这几项一定合结构）
  const suspect = found.filter(({ k }) => !k.success).map(({ r }) => r.id);
  if (suspect.length) readableDocumentIds(store, suspect);
  const keys = found.flatMap(({ r, k }) => (k.success ? [{
    id: r.id, date: r.date, status: r.status, plannedDate: r.planned_date, deliveredAt: r.delivered_at, replacedBy: r.replaced_by,
    shippedAt: k.data.shippedAt, supplierId: k.data.supplierId ?? undefined, supplierName: k.data.supplierName ?? undefined,
    customerId: k.data.customerId ?? undefined, customerName: k.data.customerName ?? undefined, lines: [],
  }] : []));
  const kept = flowLists.warehouseRows(kind, keys, { ...filter, scope: 'all', q: '' }),
    page = clampPage(paging.page, paging.pageSize, kept.length);
  const ids = kept.slice((page - 1) * paging.pageSize, page * paging.pageSize).map((r) => r.id);
  return { ids, filtered: kept.length, total: keys.length, page, pageSize: paging.pageSize };
}

type WarehouseDoc = FlowDocView<WarehouseKind>;
/**
 * 到货单行上没记采购单的（待入库时取消、再归档的到货单只记了采购明细）按挂的采购明细补上采购单编号和单号，
 * 和仓库台账（rules/receipt-events.ts、arrivals.ts）按采购明细找采购单同一个补法。到货页“已归档”档按它列单号、按采购单筛、搜单号。
 */
export function withPurchaseRefs(store: Store, docs: readonly WarehouseDoc[]): WarehouseDoc[] {
  const missing = (l: { purchaseLineId?: number | null; purchaseId?: number | null; purchaseNumber?: string }) =>
    l.purchaseLineId != null && (l.purchaseId == null || !l.purchaseNumber);
  const lineIds = docs.flatMap((d) => (d.kind === 'arrival' ? d.lines.filter(missing).map((l) => Number(l.purchaseLineId)) : []));
  if (!lineIds.length) return [...docs];
  const found = operationsForFlow.purchaseLines(store.db, [...new Set(lineIds)]);
  return docs.map((d) => {
    if (d.kind !== 'arrival') return d;
    const lines = d.lines.map((l) => {
      const line = missing(l) ? found.get(Number(l.purchaseLineId)) : undefined;
      return line ? { ...l, purchaseId: line.purchaseId, purchaseNumber: line.purchaseNumber } : l;
    });
    return { ...d, lines };
  });
}
