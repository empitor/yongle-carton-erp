import { useEffect, useEffectEvent, useState } from 'react';
import { pageParams, type DatePreset } from '../../core/shared/index';
import { LIST_PAGE_SIZE, useResettingPage } from '../../core/web/index';
import { flowLists } from '../shared/index.js';
import type { FlowPageQuery } from './flow-api';
import { useWarehouseData } from './useWarehouseData';
import type { WarehouseKind, WarehouseRecord, WarehouseRow, WarehouseScope } from './warehouse-list';

/** 进页面时看哪些：带 archived=1 的（已归档单据的链接）看已归档；带 state=pending 的、送货页默认看待处理，到货页默认看全部 */
export function routeWarehouseScope(kind: WarehouseKind, hash: string): WarehouseScope {
  const route = pageParams('warehouse', hash);
  if (route.archived) return 'archived';
  return route.state === 'pending' || kind === 'delivery' ? 'open' : 'all';
}

/** 列表的筛选条件（往来单位是 partyKey 的键，没有的是空串） */
type WarehouseFilter = { q: string; party: string; status: string; from: string; to: string; purchaseFilter?: number };

/** “已归档”这一档交给服务端的条件：按到货、送货页的规则（rules=warehouse）筛、排、分页，没有的不带 */
const archivedQuery = (kind: WarehouseKind, f: WarehouseFilter, page: number): FlowPageQuery => ({
  kind,
  archived: '1',
  rules: 'warehouse',
  q: f.q || undefined,
  party: f.party || undefined,
  state: f.status || undefined,
  from: f.from || undefined,
  to: f.to || undefined,
  purchase: f.purchaseFilter,
  page,
  pageSize: LIST_PAGE_SIZE,
});

/**
 * 到货、送货页的列表：读记录（默认只读待处理和最近的，要找更早的时读全部）、筛选（搜索、往来单位、状态、日期、
 * 待处理 / 全部 / 已归档）、翻页。待处理、全部两档的台账记录在前端筛、分页；已归档的由服务端筛好、只读这一页。
 * 规则是同一份（modules/flow/shared/flow-list.ts）。地址栏带来的条件（待处理、某一天、某张采购单）在打开时用一次。
 */
export function useWarehouseList(kind: WarehouseKind, actorId: unknown) {
  const route = pageParams('warehouse', location.hash),
    purchaseFilter = route.purchase;
  // 读了全部记录，还是只读了待处理和最近一段时间的
  const [full, setFull] = useState(false),
    [q, setQ] = useState(''),
    [scope, setScope] = useState<WarehouseScope>(() => routeWarehouseScope(kind, location.hash)),
    [status, setStatus] = useState(''),
    // 到货按供应商、送货按客户：记录上有编号的按编号（改过名的也算一家），老记录没有编号的按名称
    [party, setParty] = useState(''),
    [datePreset, setDatePreset] = useState<DatePreset>(route.date ? 'custom' : 'all'),
    [from, setFrom] = useState(route.date ?? ''),
    [to, setTo] = useState(route.date ?? '');
  const [page, setPage] = useResettingPage(JSON.stringify([q, scope, party, status, from, to]));
  const archivedScope = scope === 'archived',
    filters = { q, party, status, from, to, purchaseFilter };
  const data = useWarehouseData(kind, full, actorId, archivedScope ? archivedQuery(kind, filters, page) : null);
  const { records, recentFrom } = data;
  // 搜索、从采购单跳过来、筛到最近范围以前的日期：要在全部记录里找（读过全部就不再变）
  useEffect(() => {
    if (
      !full &&
      (q.trim() ||
        purchaseFilter ||
        (recentFrom && ((from && from < recentFrom) || (to && to < recentFrom))))
    )
      setFull(true);
  }, [full, purchaseFilter, q, from, to, recentFrom]);
  const shown: readonly WarehouseRecord[] = archivedScope ? [] : records;
  const filtered = flowLists.warehouseRows(kind, shown, { scope, ...filters });
  const total = archivedScope ? data.archivedTotal : filtered.length;
  // 页码超出（记录少了）时退到最后一页；已归档的按服务端给的实际页码
  const settle = useEffectEvent(() => {
    const last = Math.max(1, Math.ceil(total / LIST_PAGE_SIZE)),
      next = archivedScope ? (data.archivedPage ?? page) : Math.min(page, last);
    if (next !== page) setPage(next);
  });
  useEffect(() => settle(), [total, data.archivedPage]);
  const pageRows: readonly WarehouseRow[] = archivedScope
    ? data.archivedRows
    : filtered.slice((page - 1) * LIST_PAGE_SIZE, page * LIST_PAGE_SIZE);
  const filterCount = (party ? 1 : 0) + (status ? 1 : 0) + (from || to ? 1 : 0);
  const clearFilters = () => {
    setParty('');
    setStatus('');
    setDatePreset('all');
    setFrom('');
    setTo('');
  };
  return {
    ...data,
    full, setFull, q, setQ, scope, setScope, status, setStatus, party, setParty,
    datePreset, setDatePreset, from, setFrom, to, setTo, page, setPage,
    archivedScope, filtered, total, filterCount, clearFilters,
    /** 这一页：已归档的就是读到的这一页 */
    pageRows,
  };
}
export type WarehouseList = ReturnType<typeof useWarehouseList>;
