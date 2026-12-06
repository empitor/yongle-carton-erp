// 给别的模块读订单、客户、产品，合成插座值经 index.ts 对外。首屏的搜索面板也用它：这里只引请求，不引界面件
import { salesCatalog } from './catalog-api';
import { findOrders } from './list-api';
import { readRecord } from './record-api';
import type { SalesCatalogReads } from './sockets/sales-catalog-reads';

export const salesCatalogReads: SalesCatalogReads = {
  catalog: salesCatalog,
  readOrder: (id) => readRecord('orders', id),
  findOrders,
};
