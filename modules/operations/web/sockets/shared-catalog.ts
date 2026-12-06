/**
 * 形状（不是插座）：几家前端插座都有的：供应商、采购单、库存品的档案清单读法（operationsWebForApp、operationsWebForFlow、
 * operationsWebForImport），采购单状态的颜色（operationsWebForFlow、operationsWebForOverview）。
 */
import type { OperationsApi } from '../../shared/index.js';
import type { CatalogReaders, Tone } from '../../../core/web/index';

/** 供应商、采购单（全部、没到齐的）、库存品（全部、原材料、成品）几份档案清单 */
export type OperationsCatalogLists = {
  suppliers: OperationsApi['GET /suppliers']['response'];
  purchases: OperationsApi['GET /purchases']['response'];
  pendingPurchases: OperationsApi['GET /purchases']['response'];
  items: OperationsApi['GET /warehouse/items']['response'];
  rawItems: OperationsApi['GET /warehouse/items']['response'];
  finishedItems: OperationsApi['GET /warehouse/items']['response'];
};

/** 档案清单的读法：和别家的拼在一起，经基础的 readCatalog 按需并行读 */
export type OperationsCatalog = CatalogReaders<OperationsCatalogLists>;

/** 采购单状态的颜色 */
export type PurchaseStatusTone = (status: string | null | undefined) => Tone;
