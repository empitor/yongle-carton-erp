import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { errorMessage, type RecordSort } from '../shared/index';
import { useBusinessRevision } from './data-hooks';
import { LIST_PAGE_SIZE } from './ListLayout';

/** 提供时由服务端分页和排序，rows 只是当前页。 */
export type RecordPaging = {
  page: number;
  total: number;
  onPage: (page: number) => void;
  sort: RecordSort;
  onSort: (sort: RecordSort) => void;
};
/** 列表上方的提示只放没办成的事：读不出、归档或恢复失败。办成的由页面统一提示一次（changed） */
type Message = { text: string; tone: 'warning' | 'danger' } | null;
/** 列表里的一条：这里只读编号、版本、单号或名称（行的类型由列表给） */
export type SelectRow = { id: number; version: number; number?: string; name?: string; archived?: boolean };
export type LifecycleSelection<R> = { action: 'archive' | 'restore'; rows: R[] };
export type LifecycleOptions = {
  entity: import('./slots').RecordLifecycleProps['entity'];
  noun: { noun: string; unit: string };
  changed: (message?: string) => void;
  setMessage: (text: string, tone?: 'warning' | 'danger') => void;
  setSelected: (ids: number[]) => void;
};
export const recordLabel = (row: SelectRow) => row.number ?? row.name ?? String(row.id);
type SetView<R> = (row: R | null | ((current: R | null) => R | null)) => void;
/** 由服务端分页的列表：这一页的页码、筛出一共多少条、翻页 */
type PageTurn = { page: number; total: number; onPage: (page: number) => void };
/** 按一条读这一类记录（业务模块提供），由列表传进来：读回来的就是列表里那种行 */
type ReadRow<R> = (id: number | string) => Promise<R>;

/** 详情看哪条，记着是哪类记录：从客户详情点“新建订单”跳到订单页时，旧的客户记录不会被当成订单渲染（会白屏） */
function useEntityView<R extends SelectRow>(entity: string): [R | null, SetView<R>] {
  const [viewState, setViewState] = useState<{ entity: string; row: R } | null>(null);
  const setView: SetView<R> = (row) =>
    setViewState((s) => {
      const current = s?.entity === entity ? s.row : null,
        next = typeof row === 'function' ? row(current) : row;
      return next ? { entity, row: next } : null;
    });
  return [viewState?.entity === entity ? viewState.row : null, setView];
}

/** 地址里带 order= / record= 时打开那一条（产品详情点附属的产品、库存品 #warehouse?kind=…&record=，含已归档的） */
function useRouteRecord<R extends SelectRow>(
  entity: string,
  read: ReadRow<R>,
  routeId: ((hash: string) => number | undefined) | undefined,
  handlers: { open: SetView<R>; message(text: string): void },
) {
  const routeHash = typeof location === 'undefined' ? '' : location.hash;
  // 只跟着地址和记录类型重读；读、打开、提示用当时最新的那几个函数
  const fetchRow = useEffectEvent(read),
    show = useEffectEvent(handlers.open),
    report = useEffectEvent(handlers.message);
  useEffect(() => {
    const id = routeId?.(routeHash);
    if (!id) return;
    let active = true;
    fetchRow(id)
      .then((row) => {
        if (!active) return;
        if (row) show(row);
        else report('记录不存在或当前账号不可查看。');
      })
      .catch((e: unknown) => active && report(errorMessage(e)));
    return () => {
      active = false;
    };
  }, [entity, routeHash, routeId]);
}

/** 翻页那一刻记下的：新一页到了选首行还是末行，和当时这一页的行编号 */
type PendingEdge = { at: 'first' | 'last'; from: string };
const rowIdsOf = (rows: readonly { id: number }[]) => rows.map((r) => r.id).join(',');
/**
 * 页边翻页的判断（usePageEdge 用）：mark 记下翻页那一刻；arrived 看新一页到了没有，到了给要选的那一行。
 * 行编号和翻页那一刻不一样了才算到了：调用方每次渲染都新建数组、内容还是旧的这一页时不算，不会选成旧一页的首行。
 */
export const pageEdge = {
  mark: (delta: number, rows: readonly { id: number }[]): PendingEdge => ({ at: delta > 0 ? 'first' : 'last', from: rowIdsOf(rows) }),
  arrived<R extends { id: number }>(pending: PendingEdge | null, rows: readonly R[]): R | undefined {
    if (!pending || !rows.length || rowIdsOf(rows) === pending.from) return undefined;
    return pending.at === 'first' ? rows[0] : rows[rows.length - 1];
  },
};

/**
 * 详情面板的上一条、下一条走到了这一页的边上：由服务端分页的翻一页，新一页读到后选首行或末行（按行编号认新一页，见 pageEdge）。
 * paging 不给（不分页的）到了边上不动。返回 turn(delta)：往前（-1）或往后（1）翻。记录列表和单据页、到货送货页“已归档”档共用。
 */
export function usePageEdge<R extends { id: number }>(rows: readonly R[], open: (row: R) => void, paging: PageTurn | undefined) {
  const edge = useRef<PendingEdge | null>(null);
  const follow = useEffectEvent((list: readonly R[]) => {
    const row = pageEdge.arrived(edge.current, list);
    if (!row) return;
    edge.current = null;
    open(row);
  });
  useEffect(() => follow(rows), [rows]);
  return (delta: number) => {
    const target = (paging?.page ?? 0) + delta;
    if (!paging || target < 1 || target > Math.ceil(paging.total / LIST_PAGE_SIZE)) return;
    edge.current = pageEdge.mark(delta, rows);
    paging.onPage(target);
  };
}

/**
 * 业务数据变了（revision 变了）：打开着的那条按编号重读，换成读到的（它可能已不在眼前这一页、这份筛选结果里）。
 * 只看变的那一刻打开着哪一条。读不到时 closeMissing 为真就关掉详情（已经删掉的），
 * 不然留着原来那条（断网、刚被删：列表重读会带出最新的情况，不另外提示）。记录列表和单据页、到货送货页共用。
 */
export function useFreshView<R extends { id: number }>(o: {
  viewId: number | null | undefined;
  read: (id: number) => Promise<R>;
  setView: SetView<R>;
  revision: unknown;
  closeMissing?: boolean;
}) {
  const reread = useEffectEvent(() => {
    const id = o.viewId;
    if (!id) return;
    let active = true;
    o.read(id)
      .then((fresh) => active && o.setView((v) => (v?.id === id ? fresh : v)))
      .catch(() => active && o.closeMissing && o.setView((v) => (v?.id === id ? null : v)));
    return () => {
      active = false;
    };
  });
  useEffect(() => reread(), [o.revision]);
}

/**
 * 详情跟着数据走：订单、采购单被生产、送货或确认改变后按主键重读（refreshDetail，这张单可能已不在当前筛选结果里）；
 * 列表换了一份时换成新的那一行。
 */
function useFollowRows<R extends SelectRow>(o: { read: ReadRow<R>; rows: R[]; view: R | null; setView: SetView<R>; refreshDetail?: boolean }) {
  const [revision] = useBusinessRevision();
  useFreshView({ viewId: o.view?.id, read: o.read, setView: o.setView, revision: o.refreshDetail ? revision : null });
  // 只跟着 rows 换：setView 用当时最新的
  const follow = useEffectEvent((list: R[]) =>
    o.setView((current) => (current ? list.find((r) => r.id === current.id) || current : null)),
  );
  useEffect(() => follow(o.rows), [o.rows]);
}

/**
 * 记录列表的选择和翻看：右侧详情看哪条、勾选、本地分页、面板上一条下一条（到页边先翻页）、
 * 批量归档恢复、采购单到货记录的“更正”。
 */
export function useRecordSelection<R extends SelectRow>(o: {
  entity: string;
  rows: R[];
  sortedRows: R[];
  /** 按一条重读（地址里带的那条、业务变了重读详情那条） */
  read: ReadRow<R>;
  /** 范围或筛选变了：清掉勾选、回第一页、关掉详情 */
  resetKey: string;
  paging?: RecordPaging;
  routeId?: (hash: string) => number | undefined;
  refreshDetail?: boolean;
}) {
  const { entity, rows, paging } = o;
  const [view, setView] = useEntityView<R>(entity);
  const [selected, setSelected] = useState<number[]>([]),
    [localPage, setPage] = useState(1),
    [message, setMessageState] = useState<Message>(null);
  const setMessage = (text: string, tone: 'warning' | 'danger' = 'danger') =>
    setMessageState(text ? { text, tone } : null);
  const page = paging?.page ?? localPage,
    filteredTotal = paging?.total ?? rows.length;
  useRouteRecord(entity, o.read, o.routeId, { open: setView, message: setMessage });
  useFollowRows({ read: o.read, rows, view, setView, refreshDetail: o.refreshDetail });
  const turnPage = usePageEdge(rows, setView, paging && { page, total: filteredTotal, onPage: paging.onPage });
  // 范围或筛选变了才清；setMessage、setView 用当时最新的
  const reset = useEffectEvent(() => {
    setSelected([]);
    setPage(1);
    setMessage('');
    setView(null);
  });
  useEffect(() => reset(), [entity, o.resetKey]);
  // 列表里的记录换了（按编号比）才收拢勾选和页码，同一批记录重读不动
  const rowIds = rows.map((r) => r.id).join(',');
  const prune = useEffectEvent(() => {
    setSelected((s) => s.filter((id) => rows.some((r) => r.id === id)));
    setPage((p) => Math.min(p, Math.max(1, Math.ceil(rows.length / LIST_PAGE_SIZE))));
  });
  useEffect(() => prune(), [rowIds]);
  /** 面板上一条、下一条：到本页边上时由服务端分页的翻一页，新一页到了再选首行或末行 */
  const stepView = (delta: number) => {
    const index = o.sortedRows.findIndex((r) => r.id === view?.id),
      next = o.sortedRows[index + delta];
    if (next) {
      setView(next);
      if (!paging) setPage(Math.floor((index + delta) / LIST_PAGE_SIZE) + 1);
      return;
    }
    if (index >= 0) turnPage(delta);
  };
  return {
    view,
    setView,
    selected,
    setSelected,
    page,
    setPage,
    filteredTotal,
    message,
    setMessage,
    stepView,
  };
}
/** 列表的选择和翻看（useRecordSelection 返回的那些） */
export type RecordSelection<R extends SelectRow> = ReturnType<typeof useRecordSelection<R>>;
