import { purchaseStatuses, type OperationsApi, stockKind } from '../shared/index.js';
import { movementListFilters } from './movement-range';
import type { RecordSort } from '../../core/shared/index';
import { call } from '../../core/web/index';

const operations = call<OperationsApi>();

/** 地址里拼好的范围（page-state.tsx 的 recordRange：'?archived=all'、'?archived=1' 或空）里带不带已归档的 */
function archivedOf(range: string): '1' | 'all' | undefined {
  return range === '?archived=all' ? 'all' : range === '?archived=1' ? '1' : undefined;
}
/** 页面给的文字收窄成词表里的取值；空的、不认识的不带去请求 */
const oneOf = <T extends string>(values: readonly T[], value: string | undefined) => values.find((v) => v === value);
const supplierHistory = ['with', 'without'] as const;

/** 供应商页：按关键词、有没有采购往来 */
export function loadSuppliers(o: { range: string; search: string; history: string }) {
  return operations('GET /suppliers?withMetrics=1', {
    query: { archived: archivedOf(o.range), q: o.search || undefined, history: oneOf(supplierHistory, o.history) },
  });
}

/** 供应商详情里的采购单：打开详情时按这一家读（列表不带） */
export const loadSupplierPurchases = (id: number) => operations('GET /suppliers/:id/purchases', { params: { id } });

/** 按单号找这家供应商的采购单（下拉里找已到齐的）：服务端只回最近的 limit 张 */
export function findPurchases(o: { supplierId: number; number: string; limit: number }) {
  return operations('GET /purchases?withMetrics=1', {
    query: { supplierId: o.supplierId, number: o.number, page: 1, pageSize: o.limit, sort: 'recent' },
  }).then((r) => r.rows);
}

/** 采购页要用的供应商（筛选下拉、编辑窗）和库存品（编辑窗选纸板）：超级管理员连同已归档的一起 */
export function loadPurchaseLookups(superMode: boolean) {
  const query = { archived: superMode ? ('all' as const) : undefined };
  return Promise.all([
    operations('GET /suppliers?withMetrics=1', { query }),
    operations('GET /warehouse/items?withMetrics=1', { query }),
  ]);
}

/** 采购单页：服务端分页和排序 */
export function loadPurchases(o: {
  range: string;
  search: string;
  start: string;
  end: string;
  supplierFilter: string;
  /** 采购状态（存的值）：待订货、已订货、部分到货、全部到货、已取消 */
  status: string;
  pendingOnly: boolean;
  page: number;
  pageSize: number;
  sort: RecordSort;
}) {
  return operations('GET /purchases?withMetrics=1', {
    query: {
      archived: archivedOf(o.range),
      supplierId: o.supplierFilter || undefined,
      status: oneOf(purchaseStatuses, o.status),
      q: o.search || undefined,
      start: o.start || undefined,
      end: o.end || undefined,
      pending: o.pendingOnly ? '1' : undefined,
      page: o.page,
      pageSize: o.pageSize,
      sort: o.sort,
    },
  });
}

/** 库存页：原材料或成品；只看零库存时两种一起；按往来单位筛（原材料是供应商，成品是客户） */
export function loadStockItems(o: { range: string; kind: string; zeroOnly: boolean; party?: string; search?: string }) {
  const party = !o.zeroOnly && o.party ? o.party : undefined;
  return operations('GET /warehouse/items?withMetrics=1', {
    query: {
      archived: archivedOf(o.range),
      kind: o.zeroOnly ? undefined : oneOf(stockKind.values, o.kind),
      zero: o.zeroOnly ? '1' : undefined,
      supplierId: o.kind === 'raw' ? party : undefined,
      customerId: o.kind === 'raw' ? undefined : party,
      q: o.search || undefined,
    },
  });
}

/** 流水页：按仓库、变动类型、日期、关键词、某个库存品，服务端分页 */
export function loadMovements(o: {
  kind: string;
  action: string;
  start: string;
  end: string;
  search: string;
  itemId?: number;
  page: number;
  pageSize: number;
}) {
  return operations('GET /warehouse/movements?withMetrics=1', {
    query: {
      kind: oneOf(stockKind.values, o.kind),
      action: oneOf(movementListFilters.movementTypes, o.action),
      start: o.start || undefined,
      end: o.end || undefined,
      q: o.search || undefined,
      itemId: o.itemId || undefined,
      page: o.page,
      pageSize: o.pageSize,
    },
  });
}
