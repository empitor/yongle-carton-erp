import type { OperationsApi } from '../shared/index.js';
import { call } from '../../core/web/index';
import type { OperationsCatalog } from './sockets/shared-catalog';
const operations = call<OperationsApi>();

export const operationsCatalog: OperationsCatalog = {
  suppliers: (scope) => operations('GET /suppliers', { query: scope }),
  purchases: (scope) => operations('GET /purchases', { query: scope }),
  // 还没到齐的（采购单页“待到货”同一个口径：没取消、还有没到的）
  pendingPurchases: (scope) => operations('GET /purchases', { query: { pending: '1', ...scope } }),
  items: (scope) => operations('GET /warehouse/items', { query: scope }),
  rawItems: (scope) => operations('GET /warehouse/items', { query: { kind: 'raw', ...scope } }),
  finishedItems: (scope) => operations('GET /warehouse/items', { query: { kind: 'finished', ...scope } }),
};
