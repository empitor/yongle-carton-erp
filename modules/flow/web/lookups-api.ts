import { readCatalog as read, type CatalogOptions } from '../../core/web/index';
import { salesCatalogReads } from '../../sales/web/index';
import { operationsCatalogReads } from '../../operations/web/index';
import type { FlowDocView } from '../shared/index.js';
import { flowCatalog } from './catalog-api';

/**
 * 单据页对照的档案。订单、采购单、生产任务只读没办完的（订单列表“待处理”、采购单“待到货”、单据页生产任务“待处理”
 * 同一个口径）：编辑窗、更正窗、安排送货、登记完工的下拉只要这些；单据挂着的已办完的按编号补读、补送和换挂按单号搜（lookup-refs.ts）。
 */
const readers = {
  ...salesCatalogReads.catalog,
  ...operationsCatalogReads.catalog,
  ...flowCatalog,
  orders: salesCatalogReads.catalog.pendingOrders,
  purchases: operationsCatalogReads.catalog.pendingPurchases,
};
export const readCatalog = <K extends CatalogKey>(keys: readonly K[], options?: CatalogOptions) => read(readers, keys, options);
export type CatalogKey = keyof typeof readers;
export type CatalogLists = { [K in CatalogKey]: Awaited<ReturnType<(typeof readers)[K]>> };
/** 单据页的详情、窗口拿到的：档案，加上开着的生产任务名下的完工记录（按任务读，lookup-refs.ts） */
export type DeskData = CatalogLists & { productions: FlowDocView<'production'>[] };


export const emptyCatalog: CatalogLists = {
  orders: [],
  pendingOrders: [],
  products: [],
  suppliers: [],
  customers: [],
  purchases: [],
  pendingPurchases: [],
  items: [],
  rawItems: [],
  finishedItems: [],
  tasks: [],
  pendingDeliveries: [],
};

export const readLookup = <K extends CatalogKey>(key: K, all: boolean) => readCatalog([key], { all }).then((list) => list[key]);
