import type { RecordsApi } from '../../shared/index.js';
import type { CatalogReaders } from '../../../core/web/index';

/** 订单（全部、没办完的）、产品、客户几份档案清单 */
export type SalesCatalogLists = {
  orders: RecordsApi['GET /orders']['response'];
  pendingOrders: RecordsApi['GET /orders']['response'];
  products: RecordsApi['GET /products']['response'];
  customers: RecordsApi['GET /customers']['response'];
};

/** 单据流转、采购库存、识别导入和装配的搜索面板读订单、客户、产品 */
export type SalesCatalogReads = {
  /** 档案清单的读法：和别家的拼在一起，经基础的 readCatalog 按需并行读 */
  catalog: CatalogReaders<SalesCatalogLists>;
  /** 一张订单，含已归档的 */
  readOrder(id: number | string): Promise<RecordsApi['GET /orders/:id']['response']>;
  /** 按单号、品名找这家客户的订单（补送用）：服务端只回最近的 limit 张 */
  findOrders(where: {
    customerId: number;
    q: string;
    limit: number;
  }): Promise<RecordsApi['GET /orders?withMetrics=1']['response']['rows']>;
};
