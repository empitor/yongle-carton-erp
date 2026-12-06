import type { OperationsApi } from '../../shared/index.js';
import type { CatalogReaders } from '../../../core/web/index';

/** 供应商、采购单（全部、没到齐的）、库存品（全部、原材料、成品）几份档案清单 */
export type OperationsCatalogLists = {
  suppliers: OperationsApi['GET /suppliers']['response'];
  purchases: OperationsApi['GET /purchases']['response'];
  pendingPurchases: OperationsApi['GET /purchases']['response'];
  items: OperationsApi['GET /warehouse/items']['response'];
  rawItems: OperationsApi['GET /warehouse/items']['response'];
  finishedItems: OperationsApi['GET /warehouse/items']['response'];
};

/** 单据流转、识别导入和装配的搜索面板读供应商、采购单、库存品 */
export type OperationsCatalogReads = {
  /** 档案清单的读法：和别家的拼在一起，经基础的 readCatalog 按需并行读 */
  catalog: CatalogReaders<OperationsCatalogLists>;
  /** 一张采购单，含已归档的 */
  readPurchase(id: number | string): Promise<OperationsApi['GET /purchases/:id']['response']>;
  /** 按单号找这家供应商的采购单（补登、换挂用）：服务端只回最近的 limit 张 */
  findPurchases(where: {
    supplierId: number;
    number: string;
    limit: number;
  }): Promise<OperationsApi['GET /purchases?withMetrics=1']['response']['rows']>;
};
