import { useState } from 'react';
import { salesSharedForOperations, matchesProduct, orderMetrics, productIncomplete, productMetrics } from '../shared/index.js';
import { salesRecordEntities } from '../shared/deletion-display.js';
import type { RecordSort } from '../../core/shared/index';
import { DEFAULT_PAGE_SIZE } from '../../core/shared/index';
import { useResettingPage, useBusinessRevision, useLoad, RecordKit, type BusinessSlotTypes } from '../../core/web/index';
import { recordListQueries } from './record-filters';
import { loadCustomers, loadOrders, loadProducts } from './list-api';
import { useListFilters, type ListFilters } from './useListFilters';

type Props = {
  page: string;
  signedIn: boolean;
  actorId?: unknown;
  superMode: boolean;
  financeOnly: boolean;
  /** 归档页选的类型：采购库存那几类由它们自己的页面读 */
  trashEntity: BusinessSlotTypes['RecordLifecycleProps']['entity'];
};

/** 只有这几页读客户、产品、订单；今日页的经营概况自己读；归档页看采购库存的几类时由采购库存的页面自己读 */
const readsLists = ({ page, financeOnly, trashEntity }: Pick<Props, 'page' | 'financeOnly' | 'trashEntity'>) =>
  !financeOnly &&
  (page === 'orders' || page === 'customers' || page === 'products' || page === 'trash' || page === 'dashboard') &&
  page !== 'dashboard' &&
  (page !== 'trash' || salesRecordEntities.some((entity) => entity === trashEntity));

/** 每页只读自己需要的那几类。订单页和归档页要客户、产品供筛选和编辑窗使用。 */
const pagesReading = {
  customers: ['customers', 'orders', 'products', 'trash'],
  products: ['products', 'orders', 'trash'],
  orders: ['orders', 'trash'],
};
/** 筛选、页码、排序连着改时等这么久再读，只读一次（前端基础共用的那一个） */
const READ_WAIT_MS = RecordKit.READ_WAIT_MS;
/** 还没读到时的空列表和统计：每次渲染给同一份（编辑窗按传入的列表变没变决定要不要自己读） */
const noRows: never[] = [];
const noOrderMetrics = orderMetrics([]),
  noProductMetrics = productMetrics([]);

/** 订单的页码、排序，和筛选范围的签名（翻页、换排序不改变它） */
type OrderPaging = { orderPage: number; orderSort: RecordSort; orderSignature: string };

/** 这一类这次读的结果：key 为 null 是这页不读它（留着上一次读到的，不算在读、不报它的错） */
const shownState = (key: string | null, l: { loading: boolean; reloading: boolean; error: string }) => ({
  loading: key !== null && l.loading,
  reloading: key !== null && l.reloading,
  error: key === null || l.loading ? '' : l.error,
});

/**
 * 客户、产品、订单三张列表和页头统计，各自用 useLoad 读：页面、账号、查询参数是 key（变了算换一份），
 * 业务数据变了是 refresh（同一份再读，旧内容和统计数照常显示）；都等 180 毫秒，连着改只读一次。
 */
function useListData(props: Props, filters: ListFilters, paging: OrderPaging) {
  const { page, signedIn, actorId, superMode, financeOnly, trashEntity } = props;
  const { search, customerId, status, start, end, orderView, archivedView, allRecordsView, productAttention } = filters;
  const { orderPage, orderSort, orderSignature } = paging;
  const [revision, bumpRevision] = useBusinessRevision();
  const reads = signedIn && readsLists({ page, financeOnly, trashEntity });
  const q = recordListQueries({
    page, search, customerId, status, start, end, orderView, archivedView, allRecordsView, productAttention,
    superMode, orderPage, orderSort, pageSize: DEFAULT_PAGE_SIZE,
  });
  const keyOf = (kind: keyof typeof pagesReading) =>
    reads && pagesReading[kind].includes(page) ? JSON.stringify([page, actorId, q[kind]]) : null;
  const keys = { customers: keyOf('customers'), products: keyOf('products'), orders: keyOf('orders') };
  const c = useLoad(keys.customers, () => loadCustomers(q.customers), revision, READ_WAIT_MS);
  const p = useLoad(keys.products, () => loadProducts(q.products), revision, READ_WAIT_MS);
  // 订单记着是按哪个筛选范围读的：翻页、换排序时统计数不用等
  const o = useLoad(keys.orders, () => loadOrders(q.orders).then((list) => ({ list, signature: orderSignature })), revision, READ_WAIT_MS);
  const states = [shownState(keys.customers, c), shownState(keys.products, p), shownState(keys.orders, o)];
  const error = states.find((s) => s.error)?.error ?? '';
  return {
    ...shownLists(c.data, p.data, o.data?.list),
    // 换了一份在读；读不出来后点“重新加载”也算（这时列表本来就没显示）
    busy: states.some((s) => s.loading || (!!error && s.reloading)),
    error,
    // 第一次读完以前，页面下面说一句“正在连接”
    loaded: !!(c.data || p.data || o.data),
    reload: bumpRevision,
    metricsPending: states[2].loading && o.data?.signature !== orderSignature,
  };
}

/** 三张列表和页头统计：还没读到的那一类给空的 */
function shownLists(
  c: Awaited<ReturnType<typeof loadCustomers>> | null,
  p: Awaited<ReturnType<typeof loadProducts>> | null,
  o: Awaited<ReturnType<typeof loadOrders>> | undefined,
) {
  return {
    customers: c?.rows ?? noRows,
    products: p?.rows ?? noRows,
    orders: o?.rows ?? noRows,
    listMetrics: {
      ordersFiltered: o?.filteredRecords ?? 0,
      ordersPage: o?.page ?? 1,
      orders: o?.metrics ?? noOrderMetrics,
      products: p?.metrics ?? noProductMetrics,
    },
  };
}

/**
 * 订单、客户、产品、归档几页的列表：筛选条件（随地址变）、读客户、产品、订单、页头统计。
 * 一直挂着（不随换页卸载），换页后筛选、归档页选的类型和原来一样还在；只有这几页才读数据。
 */
export function useRecordLists(props: Props) {
  const { page, superMode } = props;
  const filters = useListFilters(page, superMode);
  const { search, customerId, status, start, end, orderView, archivedView, allRecordsView, productAttention } = filters;
  const [orderSort, setOrderSort] = useState<RecordSort>('recent');
  // 筛选范围变化回第一页；统计也只在范围变化时才需要等待
  const orderSignature = [page, search, customerId, status, start, end, orderView, archivedView, allRecordsView].join('|');
  const [orderPage, setOrderPage] = useResettingPage(orderSignature + '|' + orderSort);
  const data = useListData(props, filters, { orderPage, orderSort, orderSignature });
  // 归档页在超级管理员模式下读的是全部记录，这里只留已归档的；搜索词来自地址里的 q
  const visibleRecord = (r: { archived: boolean }) =>
    page === 'trash' ? r.archived : superMode && allRecordsView ? true : r.archived === archivedView;
  const words = search.toLowerCase();
  const customerRows = data.customers.filter(
    (c) => visibleRecord(c) && salesSharedForOperations.matchesOperationalRecord(c, words),
  );
  const productRows = data.products.filter(
    (p) =>
      visibleRecord(p) &&
      (!productAttention || productIncomplete(p)) &&
      matchesProduct(p, words),
  );
  return { ...data, customerRows, productRows, ...filters, orderSort, setOrderSort, setOrderPage };
}
export type RecordLists = ReturnType<typeof useRecordLists>;
