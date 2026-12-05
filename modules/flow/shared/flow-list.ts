import { today } from '../../core/shared/index.js';
import { operationsForFlow } from '../../operations/shared/index.js';
import { shipTimeReadable, type FlowDocView } from './flow-document.js';
import type { FlowKind } from './flow-kinds.js';
import { flowListQuerySchema } from './flow-requests.js';
import { matchesFlowStatus } from './physical-flow.js';
import { completableTask } from './task-progress.js';

/*
 * 单据列表的规则：服务端 GET /flow 按它筛、排、分页、算页头统计（接口表 flow-api.ts），前端只显示；
 * 到货、送货页的台账记录（没分页的两档）前端也用同一套到货、送货规则。只算数据，不引 React、不发请求。
 * 单据页（生产任务、完工记录、归档页）和到货、送货页各一套筛法、排法；还没办完、逾期、实际发货日两边共用。
 */

/** 送货单的实际发货日：出库的那天（shippedAt）；还没出库的没有。 */
function shipDate(d: { kind?: string; shippedAt?: string | null }): string {
  if (d.kind && d.kind !== 'delivery') return '';
  return d.shippedAt ? today(new Date(d.shippedAt)) : '';
}

/** 判断办没办完要看的：归档、状态、种类，生产任务的完工进度（百分比） */
type OpenState = { archived?: boolean; status: string; kind: string; progress?: number };

/** 还没办完的：待入库、待送货，以及没做完的生产任务。 */
const isOpen = (r: OpenState) =>
  !r.archived &&
  (r.status === 'draft' || (r.kind === 'task' && r.status === 'confirmed' && Number(r.progress) < 100));

/** 还没办完、计划日已经过了：待送货，或没做完的生产任务。 */
function flowOverdue(d: OpenState & { plannedDate?: string | null; date: string }) {
  if (d.archived) return false;
  const open =
    d.status === 'draft' ||
    (d.kind === 'task' && d.status === 'confirmed' && (d.progress ?? 0) < 100);
  const plan = d.kind === 'task' || d.kind === 'delivery' ? operationsForFlow.planDate(d) : '';
  return open && !!plan && plan < today();
}

/** 日期先后：早的在前是负数 */
const byDate = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** 单据页的筛选条件：看已归档的、待处理还是全部、搜索、状态叫法、日期范围（都没有的是空串） */
type FlowFilter = { archived: boolean; scope: 'open' | 'all'; q: string; state: string; from: string; to: string };
/** 有计划日的单据（生产任务、送货单）按计划日筛、排，别的按单据日期 */
const planned = (kind: string) => kind === 'task' || kind === 'delivery';
const flowDateOf = (r: FlowDocView) => (planned(r.kind) ? operationsForFlow.planDate(r) : r.date);

/**
 * 单据页的列表：按种类、待处理、搜索（整行文字）、状态、日期筛；待处理的按计划日先后排（最急的在上），
 * 其余照读出来的顺序（日期新的在上）。kind 不给就不按种类筛。
 */
function flowRows(kind: FlowKind | undefined, rows: readonly FlowDocView[], f: FlowFilter) {
  const q = f.q.toLowerCase();
  return rows
    .filter(
      (r) =>
        (!kind || r.kind === kind) &&
        (f.archived || f.scope === 'all' || isOpen(r)) &&
        (!q || JSON.stringify(r).toLowerCase().includes(q)) &&
        matchesFlowStatus(r, r.kind, f.state) &&
        (!f.from || flowDateOf(r) >= f.from) &&
        (!f.to || flowDateOf(r) <= f.to),
    )
    .sort((a, b) =>
      f.scope === 'open' && !f.archived && !!kind && planned(kind) ? byDate(flowDateOf(a), flowDateOf(b)) : 0,
    );
}

/**
 * 单据页页头的统计（只算这一种、没归档的）：未完工、逾期、能登记完工的生产任务、待入库（还没核对的）。
 * 按筛选以前的那一档算：看已归档的那一档全是 0。
 */
function flowMetrics(kind: FlowKind | undefined, rows: readonly FlowDocView[]) {
  const live = rows.filter((r) => (!kind || r.kind === kind) && !r.archived);
  return {
    open: live.filter(isOpen).length,
    overdue: live.filter(flowOverdue).length,
    completable: live.filter((r) => r.kind === 'task' && completableTask(r)).length,
    waiting: live.filter((r) => r.status === 'draft').length,
  };
}

/** 到货、送货页 */
type WarehouseKind = 'arrival' | 'delivery';
/** 到货、送货页看哪些：待处理 / 全部 / 已归档 */
type WarehouseScope = 'open' | 'all' | 'archived';
/** 到货、送货列表规则要看的一行明细：到货看采购单和纸板，送货看订单和产品（台账记录和单据的到货行都带着采购单编号和单号，没挂采购单的是空的） */
type ListLine = {
  purchaseId?: number | null;
  purchaseNumber?: string;
  orderNumber?: string;
  item?: { name: string; unit: string };
  productName?: string;
  unit?: string;
  quantity: string;
};
/**
 * 到货、送货列表规则要看的字段：台账记录和已归档的单据都能交进来，各自没有的那几项就是没有。
 * 到货带供应商、到货记录带 flowId 和 effective；送货带客户和出库、送达时间；台账记录带 pending、cancelled 标记。
 * 台账记录上的 completed 是“办完没有”（不是生产任务的完工数），这里不看。
 */
type ListRow = {
  id: number | string;
  flowId?: number;
  status: string;
  date?: string;
  pending?: boolean;
  cancelled?: boolean;
  effective?: boolean;
  replacedBy?: unknown;
  shippedAt?: string | null;
  deliveredAt?: string | null;
  plannedDate?: string | null;
  actualDate?: string | null;
  supplierId?: number;
  customerId?: number;
  supplierName?: string;
  customerName?: string;
  lines: readonly ListLine[];
};

/** 还要处理的：待送货、送货中（还没确认送达）；待入库。 */
const needsWork = (kind: WarehouseKind, r: ListRow) =>
  !!r.pending || (kind === 'delivery' && r.status === 'confirmed' && !!r.shippedAt && !r.deliveredAt);
/**
 * 列表里的日期：实际发生的那天，还没发生的按计划日。到货单登记时就填了到货日期：
 * 待入库的、撤销或更正过的都显示那天（和详情一样），不显示成“—”。
 */
const actualOf = (kind: WarehouseKind, r: ListRow) =>
  kind === 'delivery'
    ? shipDate({ ...r, kind: 'delivery' })
    : r.actualDate || (['draft', 'confirmed', 'reversed'].includes(r.status) ? r.date : '');
const warehouseDateOf = (kind: WarehouseKind, r: ListRow) => actualOf(kind, r) || r.plannedDate || r.date || '';
/** 往来单位的名字：到货是供应商，送货是客户（单据上存的名字，没存是空的） */
const partyOf = (r: ListRow) => r.supplierName || r.customerName || '';
/** 往来单位筛选用的键：记录上有编号的按编号（改过名的也算一家），老记录没有编号的按名称 */
const partyKey = (r: ListRow) =>
  r.supplierId ? 's' + r.supplierId : r.customerId ? 'c' + r.customerId : 'n:' + partyOf(r);

type RowFilter = {
  scope: WarehouseScope;
  q: string;
  party: string;
  status: string;
  from: string;
  to: string;
  /** 从采购单跳过来时只看这张采购单的到货 */
  purchaseFilter?: number;
};
/** 筛选条件下这一行留不留 */
const kept = (kind: WarehouseKind, r: ListRow, o: RowFilter) =>
  (o.scope !== 'open' || needsWork(kind, r)) &&
  (!o.q || JSON.stringify(r).toLowerCase().includes(o.q.toLowerCase())) &&
  (!o.party || partyKey(r) === o.party) &&
  matchesFlowStatus(r, kind, o.status) &&
  (!o.from || warehouseDateOf(kind, r) >= o.from) &&
  (!o.to || warehouseDateOf(kind, r) <= o.to) &&
  (!o.purchaseFilter || r.lines.some((l) => l.purchaseId === o.purchaseFilter));

/**
 * 到货、送货列表：按条件筛、排好序：待处理的按计划日先后（最急的在上）；全部的待处理排前面，其余按日期新的在上；
 * 排不出先后的照交进来的先后。列表日期和要不要处理每张先算一次再排：出库日要按业务时区换算，比较时现算，几千张就要几十毫秒。
 */
function warehouseRows<R extends ListRow>(kind: WarehouseKind, rows: readonly R[], o: RowFilter) {
  return rows
    .filter((r) => kept(kind, r, o))
    .map((r) => ({ r, date: warehouseDateOf(kind, r), work: needsWork(kind, r) ? 0 : 1 }))
    .sort((a, b) => {
      if (o.scope === 'open') return byDate(a.date, b.date);
      if (a.work !== b.work) return a.work - b.work;
      return byDate(b.date, a.date);
    })
    .map(({ r }) => r);
}

/**
 * 单据列表的查询参数和规则，前后端从这一个出口取：querySchema 是 GET /flow 的查询参数；rows、metrics 是单据页的筛排和页头统计；
 * warehouseRows 和 needsWork、actualOf、partyOf、partyKey 是到货、送货页的；isOpen、overdue、shipDate 两边共用。
 * shipTimeReadable：出库时间换算得出日期没有（换算不出的单据算内容坏了，服务端只读几项排列表时先挑出来，list-ids.ts）。
 */
export const flowLists = {
  querySchema: flowListQuerySchema,
  isOpen,
  overdue: flowOverdue,
  shipDate,
  shipTimeReadable,
  rows: flowRows,
  metrics: flowMetrics,
  warehouseRows,
  needsWork,
  actualOf,
  partyOf,
  partyKey,
};
