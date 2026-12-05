import { useEffect, useEffectEvent, useState } from 'react';
import type { FlowDocView, FlowKind } from '../shared/index.js';
import { operationsForFlow } from '../../operations/shared/index.js';
import { pageHref, pageIdOf, pageParams, today, type DatePreset } from '../../core/shared/index';
import { isPhoneNow, LIST_PAGE_SIZE, RecordKit, useBusinessRevision, useLoad, useResettingPage } from '../../core/web/index';
import { readFlowPage, readProductionBoard, type FlowPageQuery } from './flow-api';

export type FlowScope = 'open' | 'all';

/** 列表的筛选条件：看已归档的、待处理还是全部、搜索、状态、日期（没有的是空串） */
type FlowFilter = { archived: boolean; scope: FlowScope; q: string; status: string; from: string; to: string };

/** 列表这一页要给服务端的条件（筛选、排序、分页的规则在 modules/flow/shared/flow-list.ts）：没有的不带 */
function pageQuery(kind: FlowKind, f: FlowFilter, page: number): FlowPageQuery {
  return {
    kind,
    archived: f.archived ? '1' : undefined,
    scope: !f.archived && f.scope === 'open' ? 'open' : undefined,
    q: f.q || undefined,
    state: f.status || undefined,
    from: f.from || undefined,
    to: f.to || undefined,
    page,
    pageSize: LIST_PAGE_SIZE,
  };
}

/** 地址栏带来的列表条件（日期是合法的 YYYY-MM-DD 才有）：单据页也会从别的页面弹出来，按地址所在那一页的登记表读 */
type FlowRoute = { scope?: string; pending?: boolean; date?: string; view?: string; archived?: boolean; q?: string };
function flowRoute(hash: string): FlowRoute {
  const page = pageIdOf(hash);
  return page ? pageParams(page, hash) : {};
}

/**
 * 单据页（生产任务、完工记录）切了分段以后地址里写什么：刷新、复制链接回到同一档，和上面 flowRoute、routeScope 读回来的对得上。
 * key 是分段的值（排产板 board、待处理 open、全部 all、已归档 archived）；排产板不带参数（电脑上进页面默认就是它）。
 */
export function flowScopeHref(kind: FlowKind, key: string) {
  return pageHref('production', {
    view: kind === 'production' ? 'production' : undefined,
    pending: key === 'open' ? true : undefined,
    scope: key === 'all' ? 'all' : undefined,
    archived: key === 'archived' ? true : undefined,
  });
}

/** 地址栏带来的“看哪些”：看全部、某一天的看全部；只看待处理、生产任务默认只看待处理；完工记录默认全部 */
const routeScope = (route: FlowRoute, routeDate: string, kind: FlowKind): FlowScope =>
  route.scope === 'all' || routeDate ? 'all' : route.pending || kind === 'task' ? 'open' : 'all';

/** 这一天所在那一周的周一（排产板按周看） */
export function mondayOf(date: string) {
  const day = new Date(date + 'T00:00:00Z').getUTCDay();
  return operationsForFlow.shiftDate(date, -((day + 6) % 7));
}

/** 还没读到时的空列表（同一个，免得每次渲染都像换了一份） */
const noRows: FlowDocView[] = [];

/**
 * 读列表：条件变了回第一页；搜索连着打字、连着翻页等一会儿只读最后一次；从别处弹出来（dialogOnly）只开窗口，不读列表；
 * 排产板读没做完的加这一周的。
 * 业务数据变了（revision）是同一份再读一次。勾选只在这一页里：换了一页收拢，条件变了清掉。
 */
function useFlowRows(o: { kind: FlowKind; filters: FlowFilter; showBoard: boolean; dialogOnly: boolean }) {
  const [revision] = useBusinessRevision();
  const [week, setWeek] = useState(() => mondayOf(today())),
    [selected, setSelected] = useState<number[]>([]);
  const signature = JSON.stringify([o.kind, o.showBoard, o.filters]);
  const [page, setPage] = useResettingPage(signature);
  const query = pageQuery(o.kind, o.filters, page);
  const list = useLoad(
    o.dialogOnly ? null : JSON.stringify(o.showBoard ? ['board', week] : query),
    () => (o.showBoard ? readProductionBoard(week, operationsForFlow.shiftDate(week, 6)) : readFlowPage(query)),
    revision,
    RecordKit.READ_WAIT_MS,
  );
  const rows = list.data?.rows ?? noRows;
  useEffect(() => setSelected([]), [signature]);
  const rowIds = rows.map((r) => r.id).join(',');
  useEffect(() => setSelected((s) => s.filter((id) => rowIds.split(',').includes(String(id)))), [rowIds]);
  // 页码超出（例如最后一页的都办完了）时服务端落到最后一页，这里跟上
  const settle = useEffectEvent((actual: number | undefined) => {
    if (actual && actual !== page) setPage(actual);
  });
  useEffect(() => settle(list.data?.page), [list.data?.page]);
  return {
    rows, revision, loading: list.loading, error: list.error, week, setWeek, page, setPage, selected, setSelected,
    /** 筛出来一共多少条（翻页用） */
    total: list.data?.filteredRecords ?? 0,
    metrics: list.data?.metrics,
  };
}

/**
 * 单据页的列表：条件（搜索、状态、日期、待处理、已归档）交给服务端筛、排、分页，读回这一页和页头统计；业务数据变了就重读。
 * 地址栏带来的条件（看全部、只看待处理、某一天、已归档、完工记录）在打开时用一次。
 */
export function useFlowList({ mode, recycle, dialogOnly }: { mode: FlowKind; recycle: boolean; dialogOnly: boolean }) {
  const route = flowRoute(location.hash);
  const routeDate = route.date ?? '';
  // 排产板靠拖动，手机上默认用列表；从链接带了筛选条件进来的也看列表。
  const [listView, setListView] = useState(
    isPhoneNow() || route.scope === 'all' || !!route.pending || !!routeDate,
  );
  const [kind, setKind] = useState<FlowKind>(
      mode === 'task' && route.view === 'production' ? 'production' : mode,
    ),
    [q, setQ] = useState(''),
    [status, setStatus] = useState(''),
    [archived, setArchived] = useState(recycle || !!route.archived),
    // 待处理：生产任务默认只看没做完的；完工记录默认全部（登记即入库，待入库的很少）
    [scope, setScope] = useState<FlowScope>(() => routeScope(route, routeDate, kind)),
    [datePreset, setDatePreset] = useState<DatePreset>(routeDate ? 'custom' : 'all'),
    [from, setFrom] = useState(routeDate),
    [to, setTo] = useState(routeDate);
  const showBoard = kind === 'task' && mode === 'task' && !listView && !recycle && !archived && !dialogOnly;
  const read = useFlowRows({ kind, filters: { archived, scope, q, status, from, to }, showBoard, dialogOnly });
  const filterCount = (status ? 1 : 0) + (from || to ? 1 : 0);
  const clearFilters = () => {
    setStatus('');
    setDatePreset('all');
    setFrom('');
    setTo('');
  };
  return {
    ...read,
    kind, setKind, listView, setListView, q, setQ, status, setStatus, archived, setArchived, scope, setScope,
    datePreset, setDatePreset, from, setFrom, to, setTo,
    showBoard, planned: kind === 'task' || kind === 'delivery', filterCount, clearFilters,
  };
}
