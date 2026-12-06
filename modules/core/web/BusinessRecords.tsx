import { useEffect, useState, type ComponentType, type ReactNode } from 'react';
import { DEFAULT_PAGE_SIZE, compareRecords, type RecordSort } from '../shared/index';
import { canEditBusiness, useAuthState } from './auth-state';
import { FormMessage } from './Message';
import { Hint } from './Record';
import { Pagination } from './ListLayout';
import { useBulkActions, type BulkPlanner } from './bulk-actions';
import type { RecordCellContext, SortRecordHead } from './record-cells';
import RecordTable from './RecordTable';
import RecordSelectionBar from './RecordSelectionBar';
import { SelectModeButton } from './SelectModeButton';
import { ListToolbarFrame } from './ListToolbar';
import SortHead from './SortHead';
import { recordLabel, useRecordSelection, type LifecycleOptions, type LifecycleSelection,
  type RecordPaging, type RecordSelection, type SelectRow } from './useRecordSelection';

export type ListPanelProps<R> = {
  row: R; archived: boolean; canEdit: boolean; superMode: boolean; localAdmin: boolean; busy: boolean;
  onEdit(): void; onLifecycle(): void; onHistory(): void; onDelete(): void; onMove?: () => void;
  /** 列表给了更正窗（RecordListDialogs.correct）、能编辑时才有：打开它更正详情里挂着的某一张 */
  correct?: (id: number) => void;
  close(): void; previous(): void; next(): void;
};
type DialogEnds = { close(): void; done(message: string): void };
/**
 * 列表里开的窗，由用的一方从自己的插槽给：修改历史（history）、永久删除（remove）；
 * correct 只有详情里能更正别的单据的那类给（采购单详情更正到货单），打开前先关上详情。
 */
export type RecordListDialogs<E, R> = {
  history: ComponentType<{ module: E; id: number; label: string; close(): void }>;
  remove: ComponentType<{ module: E; rows: R[] } & DialogEnds>;
  correct?: ComponentType<{ id: number } & DialogEnds>;
};
export type RecordListDefinition<R, D> = {
  noun: string;
  unit: string;
  read(id: number | string): Promise<R>;
  routeId?: (hash: string) => number | undefined;
  refreshDetail?: boolean;
  dueDate?: (row: R) => string | null | undefined;
  head: (sort: SortRecordHead) => ReactNode;
  cells: (props: { row: R; cell: RecordCellContext<R> }) => ReactNode;
  panel: ComponentType<ListPanelProps<R>>;
  bulk: BulkPlanner<R, D>;
};
type Family<R> = Pick<RecordCellContext<R>, 'leading' | 'trailing'> & { sortedRows: R[] };
export type BusinessRecordProps<R extends SelectRow> = {
  rows: R[];
  archived: boolean;
  edit(row: R): void;
  changed(message?: string): void;
  allRecords?: boolean;
  recycle?: boolean;
  onMove?: (row: R) => void;
  filterKey?: string;
  paging?: RecordPaging;
  empty?: { title: string; description: string };
};
type Props<R extends SelectRow, D, E extends string> = BusinessRecordProps<R> & {
  entity: E;
  definition: RecordListDefinition<R, D>;
  dialogs: RecordListDialogs<E, R>;
  useFamily: (rows: R[], sorted: R[]) => Family<R>;
  useLifecycle: (options: LifecycleOptions<E>) => { busy: boolean; execute(selection: LifecycleSelection<R>): void };
};

function useRecordDialogs<R extends SelectRow, E extends string>(
  o: Pick<Props<R, never, E>, 'entity' | 'dialogs' | 'changed'>,
  resetKey: string,
  s: RecordSelection<R>,
) {
  const { entity, changed, dialogs: { history: History, remove: Remove, correct: Correct } } = o;
  const [context, setContext] = useState<R | null>(null);
  const [permanent, setPermanent] = useState<R[] | null>(null);
  const [correction, setCorrection] = useState<number | null>(null);
  useEffect(() => setPermanent(null), [entity, resetKey]);
  const history = (row: R) => { setContext(row); s.setView(null); };
  const correct = (id: number) => { s.setView(null); setCorrection(id); };
  const deleted = (message: string) => {
    const removed = new Set(permanent?.map((row) => row.id));
    s.setMessage('');
    setPermanent(null);
    s.setSelected([]);
    s.setView((view) => view && removed.has(view.id) ? null : view);
    changed(message);
  };
  const display = <>
    {context && <History module={entity} id={context.id} label={recordLabel(context)} close={() => setContext(null)} />}
    {permanent && <Remove module={entity} rows={permanent} close={() => setPermanent(null)} done={deleted} />}
    {Correct && correction !== null && (
      <Correct
        id={correction}
        close={() => setCorrection(null)}
        done={(message) => { setCorrection(null); changed(message); }}
      />
    )}
  </>;
  return { history, correct: Correct && correct, remove: setPermanent, display };
}

function useRecords<R extends SelectRow, D, E extends string>(o: Props<R, D, E>) {
  const { definition: d, entity, paging, rows, archived, filterKey = '', allRecords = false } = o;
  const session = useAuthState();
  const canEdit = canEditBusiness(session);
  const superMode = !!session?.actor?.superAdminMode;
  const [localSort, setLocalSort] = useState<RecordSort>('recent');
  const sort = paging?.sort ?? localSort;
  const family = o.useFamily(rows, paging ? rows : [...rows].sort(compareRecords(sort, d.dueDate)));
  const { sortedRows } = family;
  const resetKey = [archived, allRecords, filterKey].join('|');
  const s = useRecordSelection({ entity, rows, sortedRows, resetKey, paging, read: d.read,
    routeId: d.routeId, refreshDetail: d.refreshDetail });
  const lifecycle = o.useLifecycle({ entity, noun: d, changed: o.changed, setMessage: s.setMessage, setSelected: s.setSelected });
  const dialogs = useRecordDialogs(o, resetKey, s);
  const archivedView = archived || !!o.recycle;
  const picked = rows.filter((row) => s.selected.includes(row.id));
  const clear = () => s.setSelected([]);
  const bulk = useBulkActions(d.bulk, picked, canEdit && !archivedView, clear);
  const setSort = (next: RecordSort) => {
    if (paging) paging.onSort(next);
    else setLocalSort(next);
    s.setPage(1);
  };
  const sortHead: SortRecordHead = (text, column, className) => (
    <SortHead text={text} column={column} className={className} sort={sort} onSort={setSort} />
  );
  const cell: RecordCellContext<R> = {
    leading: family.leading,
    trailing: family.trailing,
    isArchived: (row) => row.archived ?? archived,
    rowKey: (row, text) => (
      <button className="row-key" aria-label={'查看 ' + text} onClick={() => s.setView(row)}>{text}</button>
    ),
  };
  const pageRows = paging ? rows : sortedRows.slice((s.page - 1) * DEFAULT_PAGE_SIZE, s.page * DEFAULT_PAGE_SIZE);
  return { s, dialogs, lifecycle, cell, sortHead, pageRows, picked, clear, bulk, archivedView,
    canEdit, superMode, localAdmin: !!session?.actor?.localAdministrator };
}

function OpenRecord<R extends SelectRow, D, E extends string>({ options: o, state }: {
  options: Props<R, D, E>;
  state: ReturnType<typeof useRecords<R, D, E>>;
}) {
  const { s, canEdit, superMode, localAdmin, dialogs, lifecycle, cell } = state;
  const { panel: Panel } = o.definition;
  const { view } = s;
  if (!view) return null;
  const archived = cell.isArchived(view);
  return (
    <Panel row={view} archived={archived} canEdit={canEdit} superMode={superMode} localAdmin={localAdmin} busy={lifecycle.busy}
      onEdit={() => { o.edit(view); s.setView(null); }}
      onLifecycle={() => lifecycle.execute({ action: archived ? 'restore' : 'archive', rows: [view] })}
      onHistory={() => dialogs.history(view)} onDelete={() => dialogs.remove([view])}
      onMove={o.onMove && (() => o.onMove?.(view))} correct={canEdit ? dialogs.correct : undefined}
      close={() => s.setView(null)} previous={() => s.stepView(-1)} next={() => s.stepView(1)}
    />
  );
}

export default function BusinessRecords<R extends SelectRow, D, E extends string>(o: Props<R, D, E>) {
  const { definition: d, entity, paging, rows } = o;
  const m = useRecords(o);
  const { s } = m;
  return (
    <>
    {/* 手机上没有列表工具栏时（归档页里的订单、客户、产品）由这里出“选择”；有工具栏时它不出 */}
    <SelectModeButton fallback frame={(button) => <ListToolbarFrame label={d.noun + '列表操作'}>{button}</ListToolbarFrame>} />
    <section className="panel business-records" data-entity={entity}>
      <h2 className="sr-only">{d.noun}列表</h2>
      {/* 全没办成是出错（红色、读屏立刻念）；办成一部分是提醒，读屏照常念、不抢先 */}
      {s.message && (s.message.tone === 'danger' ? <FormMessage>{s.message.text}</FormMessage> :
        <Hint tone={s.message.tone} role="status">{s.message.text}</Hint>)}
      <RecordTable noun={d.noun} rows={rows} pageRows={m.pageRows} pageOnly={!!paging}
        selected={s.selected} setSelected={s.setSelected} viewId={s.view?.id} open={s.setView}
        head={d.head(m.sortHead)} cells={(row) => d.cells({ row, cell: m.cell })} empty={o.empty}
      />
      <RecordSelectionBar unit={d.unit} picked={m.picked} canEdit={m.canEdit} superMode={m.superMode}
        archivedView={m.archivedView} busy={m.lifecycle.busy} isArchived={m.cell.isArchived}
        lifecycle={m.lifecycle.execute} remove={m.dialogs.remove} clear={m.clear} bulk={m.bulk}
      />
      {s.filteredTotal > DEFAULT_PAGE_SIZE && (
        <Pagination page={s.page} total={s.filteredTotal} pageSize={DEFAULT_PAGE_SIZE} onChange={paging ? paging.onPage : s.setPage} />
      )}
      {m.dialogs.display}
      <OpenRecord options={o} state={m} />
    </section>
    </>
  );
}
