import { rows } from '../../schema/rows.js';
import { count, many, type Store } from '../../../core/server/index.js';
import { quantityText, quantityUnits } from '../../../core/shared/index.js';
import { operationsReads } from '../../../operations/server/index.js';
import { flowEntity, flowKinds, type FlowDocView, type FlowKind } from '../../shared/index.js';
import { confirmedProduction, draftIds } from './read.js';

/*
 * 单据列表（GET /flow）的读法：先圈候选编号、再按编号组装视图（read.ts 的 list），只看没办完的、按日期范围筛的不整类组装；
 * 圈出来的只多不漏，列表规则（modules/flow/shared/flow-list.ts）再按组装好的视图逐条筛。另有这一档的张数、到货行补采购单。只读，不写库。
 */

const idRow = rows.flow_documents.pick({ id: true });
const taskRow = idRow.extend({ quantity: quantityText });

/**
 * 还没办完的单据编号：还没核对的（kind 不给是全部种类），加上已入库的完工合格数还不到计划数的已下达生产任务。
 * 完工按 read.ts 的 confirmedProduction 合计（和整类读任务时算完工进度同一个口径），任务只取计划数，不解析整张单据。
 */
export function openIds(store: Store, kind?: FlowKind) {
  const drafts = draftIds(store, kind);
  if (kind && kind !== 'task') return drafts;
  const good = new Map([...confirmedProduction(store)].map(([taskId, done]) => [taskId, done.reduce((sum, p) => sum + p.good, 0)]));
  const tasks = many(store.db, taskRow, "SELECT id,json_extract(document,'$.quantity') AS quantity FROM flow_documents WHERE kind='task' AND status='confirmed'");
  return [...drafts, ...tasks.filter((t) => (good.get(t.id) || 0) < quantityUnits(t.quantity)).map((t) => t.id)];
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

/**
 * 单据列表这一档在筛选之前有几张（列表回答的 totalRecords）：archived 已归档的、live 没归档的、every 连已归档的全部。
 * 待处理那一档的张数由调用方按组装好的没办完的单据数（不另读）。kind 不给是全部种类。
 */
export function tabCount(store: Store, kind: FlowKind | undefined, tab: 'archived' | 'live' | 'every') {
  const k = kind ?? null;
  if (tab === 'every') return count(store.db, 'SELECT COUNT(*) FROM flow_documents WHERE (? IS NULL OR kind=?)', k, k);
  const archived = JSON.stringify((kind ? [kind] : flowKinds).flatMap((one) => [...store.archivedIds(flowEntity(one))]));
  return tab === 'archived'
    ? count(store.db, 'SELECT COUNT(*) FROM flow_documents WHERE (? IS NULL OR kind=?) AND id IN (SELECT value FROM json_each(?))', k, k, archived)
    : count(store.db, 'SELECT COUNT(*) FROM flow_documents WHERE (? IS NULL OR kind=?) AND id NOT IN (SELECT value FROM json_each(?))', k, k, archived);
}

type WarehouseDoc = FlowDocView<'arrival' | 'delivery'>;
/**
 * 到货单行上没记采购单的（待入库时取消、再归档的到货单只记了采购明细）按挂的采购明细补上采购单编号和单号，
 * 和仓库台账（rules/receipt-events.ts、arrivals.ts）按采购明细找采购单同一个补法。到货页“已归档”档按它列单号、按采购单筛、搜单号。
 */
export function withPurchaseRefs(store: Store, docs: readonly WarehouseDoc[]): WarehouseDoc[] {
  const missing = (l: { purchaseLineId?: number | null; purchaseId?: number | null; purchaseNumber?: string }) =>
    l.purchaseLineId != null && (l.purchaseId == null || !l.purchaseNumber);
  const lineIds = docs.flatMap((d) => (d.kind === 'arrival' ? d.lines.filter(missing).map((l) => Number(l.purchaseLineId)) : []));
  if (!lineIds.length) return [...docs];
  const found = operationsReads.purchaseLines(store.db, [...new Set(lineIds)]);
  return docs.map((d) => {
    if (d.kind !== 'arrival') return d;
    const lines = d.lines.map((l) => {
      const line = missing(l) ? found.get(Number(l.purchaseLineId)) : undefined;
      return line ? { ...l, purchaseId: line.purchaseId, purchaseNumber: line.purchaseNumber } : l;
    });
    return { ...d, lines };
  });
}
