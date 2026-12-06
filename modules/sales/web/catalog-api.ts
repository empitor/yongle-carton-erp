import type { RecordsApi } from '../shared/index.js';
import { call, readCatalog as read, type CatalogOptions, type CatalogReaders } from '../../core/web/index';
import type { SalesCatalogLists as CatalogLists } from './sockets/sales-catalog-reads';
const records = call<RecordsApi>();

export const salesCatalog: CatalogReaders<CatalogLists> = {
  orders: (scope) => records('GET /orders', { query: scope }),
  pendingOrders: (scope) => records('GET /orders', { query: { view: 'pending', ...scope } }),
  products: (scope) => records('GET /products', { query: scope }),
  customers: (scope) => records('GET /customers', { query: scope }),
};


export const readCatalog = <K extends keyof CatalogLists>(keys: readonly K[], options?: CatalogOptions) =>
  read(salesCatalog, keys, options);
