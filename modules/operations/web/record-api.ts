import type { OperationsApi } from '../shared/index.js';
import { call } from '../../core/web/index';

const operations = call<OperationsApi>();

export const readPurchase = (id: number | string) => operations('GET /purchases/:id', { params: { id } });
export const readStockItem = (id: number | string) => operations('GET /warehouse/items/:id', { params: { id } });
