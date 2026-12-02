import { useEffect, useEffectEvent } from 'react';
import { Plus, RefreshCw } from 'lucide-react';
import { ErrorBoundary, FormMessage, ListSummary, PageHeading, type AuthState, type BusinessSlotTypes } from '../../core/web/index';
import KindRecords, { type ListKind } from './KindRecords';
import RecordEditors, { useRecordEditor } from './RecordEditors';
import RecordsToolbar from './RecordsToolbar';
import { useRecordLists, type RecordLists } from './useRecordLists';

/** 页头的统计：订单（范围内、待完成、逾期）、客户数、产品（范围内、资料不全，点一下只看这些） */
function ListMeta({ page, lists }: { page: string; lists: RecordLists }) {
  const { busy, listMetrics, metricsPending, productAttention } = lists;
  if (page === 'orders')
    return (
      <ListSummary
        items={[
          { label: '订单', value: metricsPending ? '—' : listMetrics.orders.total, hint: '当前范围' },
          { label: '待完成', value: metricsPending ? '—' : listMetrics.orders.pending, hint: '已确认、生产中、待发货' },
          { label: '逾期', value: metricsPending ? '—' : listMetrics.orders.overdue, hint: '过了交期还没发完' },
        ]}
      />
    );
  if (page === 'customers') return <ListSummary items={[{ label: '客户', value: busy ? '—' : lists.customerRows.length }]} />;
  if (page === 'products')
    return (
      <ListSummary
        items={[
          { label: '产品', value: busy ? '—' : listMetrics.products.total, hint: '当前范围' },
          {
            // 点一下只看资料不全的；再点恢复。只是提醒，不影响下单和导入
            label: '资料不全',
            value: busy ? '—' : listMetrics.products.incomplete,
            hint: productAttention ? '正在只看这些，点一下恢复' : '点一下只看这些',
            onClick: () => lists.setProductAttention((v) => !v),
            active: productAttention,
          },
        ]}
      />
    );
  return null;
}

/** 列表空时的一句话：订单“待处理”都办完了、产品“资料不全”一个都没有，各说一句；别的用列表默认的 */
function emptyHint(listPage: ListKind, lists: RecordLists) {
  if (listPage === 'orders' && lists.listScope === 'pending' && !lists.search && !lists.orderFilterCount)
    return { title: '没有要处理的订单', description: '都发完了。切到“全部”看历史订单，或点右上角“新建订单”。' };
  if (listPage === 'products' && lists.productAttention)
    return { title: '没有资料不全的产品', description: '点上面“资料不全”恢复看全部。' };
  return undefined;
}


/**
 * 订单、客户、产品页头只放一个主按钮“新建××”；刷新去掉（数据会自动刷新），
 * 订单页的“AI 导入”去掉（侧栏和右上角“新建”里都有）
 */
const createLabels: Record<ListKind, string> = { customers: '新建客户', products: '新建产品', orders: '新建订单' };


/** 列表读不出来：原因和“重新加载” */
function ListError({ error, reload }: { error: string; reload: () => void }) {
  return (
    <FormMessage
      action={
        <button onClick={reload}>
          <RefreshCw size={14} />
          重新加载
        </button>
      }
    >
      {error}
    </FormMessage>
  );
}

/** 订单由服务端分页排序 */
const orderPaging = (lists: RecordLists) => ({
  page: lists.listMetrics.ordersPage,
  total: lists.listMetrics.ordersFiltered,
  onPage: lists.setOrderPage,
  sort: lists.orderSort,
  onSort: lists.setOrderSort,
});


const listKinds: readonly ListKind[] = ['orders', 'customers', 'products'];
const listKindOf = (page: string) => listKinds.find((kind) => kind === page);
type SalesHeadingProps = { kind: ListKind; title: string; lists: RecordLists; canCreate: boolean; create(): void };
function SalesHeading({ kind, title, lists, canCreate, create }: SalesHeadingProps) {
  return <PageHeading title={title} meta={!lists.error && <ListMeta page={kind} lists={lists} />}
    primary={canCreate && { label: createLabels[kind], icon: <Plus size={17} />, disabled: lists.busy || !!lists.error, onClick: create }} />;
}

type Props = {
  page: string; routeKey: string; auth: AuthState; financeOnly: boolean; canCreate: boolean; title: string;
  trashEntity: BusinessSlotTypes['RecordLifecycleProps']['entity']; archiveChange: number; showTrash: boolean;
  notify: (message: string, tone?: 'done' | 'error') => void;
};

/** 销售页在首次打开后一直挂着，切页时保留筛选。归档页也用同一套读取和编辑窗。 */
export default function SalesPages({ page, routeKey, auth, financeOnly, canCreate, title, trashEntity, archiveChange, showTrash, notify }: Props) {
  const superMode = !!auth.actor?.superAdminMode;
  const lists = useRecordLists({ page, signedIn: !!auth.actor, actorId: auth.actor?.id, superMode, financeOnly, trashEntity });
  const clearArchiveSearch = useEffectEvent(() => { if (page === 'trash') lists.setSearch(''); });
  useEffect(() => { if (archiveChange) clearArchiveSearch(); }, [archiveChange]);
  const { editor, setEditor } = useRecordEditor({ page, routeKey, signedIn: !!auth.actor, canCreate, notify });
  const changed = (message?: string) => { if (message) notify(message); lists.reload(); };
  const regular = listKindOf(page);
  const archived = showTrash ? listKindOf(trashEntity) : undefined;
  const kind = auth.actor && (regular || archived);
  const { busy, error, productAttention } = lists;
  return (
    <>
      {kind && (
        <ErrorBoundary key={page}>
          {regular && <SalesHeading kind={regular} title={title} lists={lists} canCreate={canCreate} create={() => setEditor({ kind: regular })} />}
          {error && <ListError error={error} reload={lists.reload} />}
          {regular && <RecordsToolbar page={regular} lists={lists} superMode={superMode} />}
          {(!error || !!archived) && (
            <KindRecords key={kind} kind={kind} lists={lists} edit={setEditor} changed={changed}
              archived={!!archived || lists.archivedView} recycle={!!archived}
              filterKey={regular ? [lists.search, lists.customerId, lists.status, lists.start, lists.end, lists.orderView, productAttention].join('|') : undefined}
              empty={regular && emptyHint(regular, lists)} paging={regular === 'orders' ? orderPaging(lists) : undefined}
              allRecords={!!regular && lists.allRecordsView && superMode}
            />
          )}
          {busy && !lists.loaded && <div className="empty">正在连接本机数据库…</div>}
        </ErrorBoundary>
      )}
      <RecordEditors editor={editor} setEditor={setEditor} customers={lists.customers} products={lists.products}
        loading={busy} routeKey={routeKey} notify={notify} />
    </>
  );
}
