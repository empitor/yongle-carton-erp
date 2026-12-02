import { readCatalog as read, type CatalogOptions } from '../../core/web/index';
import { salesCatalog } from '../../sales/web/index';
import { operationsCatalog } from './catalog-api';

const readers = { ...salesCatalog, ...operationsCatalog };
export const readCatalog = <K extends CatalogKey>(keys: readonly K[], options?: CatalogOptions) => read(readers, keys, options);
type CatalogKey = keyof typeof readers;
export type CatalogLists = { [K in CatalogKey]: Awaited<ReturnType<(typeof readers)[K]>> };
