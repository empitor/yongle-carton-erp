import type { OperationsApi } from '../shared/index.js';
import { call, type CatalogReaders } from '../../core/web/index';
const operations = call<OperationsApi>();

type CatalogLists = {
  suppliers: OperationsApi['GET /suppliers']['response'];
  purchases: OperationsApi['GET /purchases']['response'];
  pendingPurchases: OperationsApi['GET /purchases']['response'];
  items: OperationsApi['GET /warehouse/items']['response'];
  rawItems: OperationsApi['GET /warehouse/items']['response'];
  finishedItems: OperationsApi['GET /warehouse/items']['response'];
};

export const operationsCatalog: CatalogReaders<CatalogLists> = {
  suppliers: (scope) => operations('GET /suppliers', { query: scope }),
  purchases: (scope) => operations('GET /purchases', { query: scope }),
  // 还没到齐的（采购单页“待到货”同一个口径：没取消、还有没到的）
  pendingPurchases: (scope) => operations('GET /purchases', { query: { pending: '1', ...scope } }),
  items: (scope) => operations('GET /warehouse/items', { query: scope }),
  rawItems: (scope) => operations('GET /warehouse/items', { query: { kind: 'raw', ...scope } }),
  finishedItems: (scope) => operations('GET /warehouse/items', { query: { kind: 'finished', ...scope } }),
};
