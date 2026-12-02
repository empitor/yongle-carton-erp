import { readCatalog as read, type CatalogOptions } from '../../core/web/index';
import { salesCatalog } from '../../sales/web/index';
import { operationsCatalog } from '../../operations/web/index';
import { flowCatalog } from './catalog-api';

const readers = { ...salesCatalog, ...operationsCatalog, ...flowCatalog };
export const readCatalog = <K extends CatalogKey>(keys: readonly K[], options?: CatalogOptions) => read(readers, keys, options);
export type CatalogKey = keyof typeof readers;
export type CatalogLists = { [K in CatalogKey]: Awaited<ReturnType<(typeof readers)[K]>> };


export const emptyCatalog: CatalogLists = {
  orders: [],
  pendingOrders: [],
  products: [],
  suppliers: [],
  customers: [],
  purchases: [],
  items: [],
  rawItems: [],
  finishedItems: [],
  tasks: [],
  productions: [],
  pendingDeliveries: [],
};

export const readLookup = <K extends CatalogKey>(key: K, all: boolean) => readCatalog([key], { all }).then((list) => list[key]);
