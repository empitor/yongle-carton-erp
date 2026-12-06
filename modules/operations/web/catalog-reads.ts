// 给别的模块读供应商、采购单、库存品，合成插座值经 index.ts 对外。首屏的搜索面板也用它：这里只引请求，不引界面件
import { operationsCatalog } from './catalog-api';
import { findPurchases } from './list-api';
import { readPurchase } from './record-api';
import type { OperationsCatalogReads } from './sockets/operations-catalog-reads';

export const operationsCatalogReads: OperationsCatalogReads = { catalog: operationsCatalog, readPurchase, findPurchases };
