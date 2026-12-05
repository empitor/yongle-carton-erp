import type { z } from 'zod';
import type { ApiJson, Empty, pagingSchema } from '../../core/shared/index.js';
import type { MovementSummary, inventoryMetrics, purchaseMetrics } from './business-metrics.js';
import type { movementFilterSchema } from './movement-filters.js';
import type { movementSchema, purchaseSchema, stockItemSchema, supplierSchema } from './operations.js';
import type { archivedQuerySchema, operationsListQuerySchema, orderBatchDraftSchema } from './operations-requests.js';
import type { MovementRevision, OrderBatchDraft, SupplierPurchase, SupplierView } from './operations-views.js';
import type { batchReceiveSchema, batchScheduleSchema } from './order-batch.js';
import type { purchaseFilterSchema } from './purchase-filters.js';
import type { RecordStatusAction, recordStatusInputSchema, ListResult } from '../../sales/shared/index.js';
import type { MovementView, OrderBatchView, PurchaseView, StockItemView } from './stock-flow-views.js';

/*
 * 采购库存的接口表（modules/operations/server/router.ts 挂在 /api 下）。
 * 查询和正文沿用服务端的 zod 输入，回答用 stock-flow-views.ts 的完整视图。
 * 到货单的具体结构由调用方提供，采购库存只约定这一个结果字段是 JSON。
 */

/** 修改带打开时读到的版本号 */
type Versioned<T> = T & { version: number };
/** 带不带已归档的：'1' 只看已归档，'all' 连同已归档的（要超级管理员模式） */
type ArchivedQuery = z.input<typeof archivedQuerySchema>;
/** 分页：不给 page 时回全部筛出来的（modules/core/shared/paging.ts） */
type PageQuery = z.input<typeof pagingSchema>;
/** 库存品列表的筛选（和供应商列表同一套） */
type ListQuery = z.input<typeof operationsListQuerySchema>;
type PurchaseQuery = z.input<typeof purchaseFilterSchema> & ArchivedQuery;
type MovementQuery = z.input<typeof movementFilterSchema>;
type InventoryMetrics = ReturnType<typeof inventoryMetrics>;

type PurchaseInput = z.input<typeof purchaseSchema>;
type StockInput = z.input<typeof stockItemSchema>;

/** 采购单的状态动作：改成待到货、退回待订货、取消（要原因）、恢复，各一个地址，回改完的整张采购单 */
type PurchaseStatusActions = {
  [A in RecordStatusAction as `POST /purchases/:id/${A}`]: { body: z.input<typeof recordStatusInputSchema>; response: PurchaseView };
};

/** 采购单 */
type PurchaseApi = PurchaseStatusActions & {
  'GET /purchases': { query?: PurchaseQuery; response: PurchaseView[] };
  /** 分页并带统计；suppliers 是筛选范围里的全部供应商（筛选下拉用，当前页不一定都有） */
  'GET /purchases?withMetrics=1': {
    query?: PurchaseQuery & PageQuery;
    response: ListResult<PurchaseView, ReturnType<typeof purchaseMetrics>> & { suppliers: { id: number; name: string }[] };
  };
  'GET /purchases/:id': { response: PurchaseView };
  'POST /purchases': { body: PurchaseInput; response: PurchaseView };
  /** 整张保存不改状态（改状态走状态动作） */
  'PUT /purchases/:id': { body: Versioned<PurchaseInput>; response: PurchaseView };
};

/** 库存品和库存流水 */
type StockApi = {
  'GET /warehouse/items': { query?: ListQuery; response: StockItemView[] };
  /** 带统计：原材料、成品分开算 */
  'GET /warehouse/items?withMetrics=1': {
    query?: ListQuery;
    response: { rows: StockItemView[]; totalRecords: number; metrics: { raw: InventoryMetrics; finished: InventoryMetrics } };
  };
  /** 一个库存品（归档的也能看），带 used：有没有出入库记录或被单据、采购明细引用 */
  'GET /warehouse/items/:id': { response: StockItemView & { used: boolean } };
  'POST /warehouse/items': { body: StockInput; response: StockItemView };
  'PUT /warehouse/items/:id': { body: Versioned<StockInput>; response: StockItemView };
  /** 手工入库、出库、盘点调整：一笔流水 */
  'POST /warehouse/items/:id/move': { body: z.input<typeof movementSchema>; response: { movementId: string; item: StockItemView } };
  /** 这个产品的成品库存品（一个产品只有一个，归档的也算），没有是 null */
  'GET /warehouse/product-stock/:id': { response: { id: number; name: string; archived: boolean } | null };
  'GET /warehouse/movements': { query?: MovementQuery; response: MovementView[] };
  /** 带统计，给了页码就分页（流水只按业务日期倒序，没有排序参数） */
  'GET /warehouse/movements?withMetrics=1': {
    query?: MovementQuery & Omit<PageQuery, 'sort'>;
    response: ListResult<MovementView, MovementSummary>;
  };
  'GET /warehouse/movements/:id/revisions': { response: MovementRevision[] };
};

/** 订货单和挂在它下面的登记到货 */
type BatchApi<A extends ApiJson> = {
  'POST /order-batches/draft': { body: z.input<typeof orderBatchDraftSchema>; response: OrderBatchDraft };
  /** 还没到齐的订货单 */
  'GET /order-batches': { response: OrderBatchView[] };
  /** 采购单所在的订货单，不在订货单里是 null */
  'GET /order-batches/by-purchase/:id': { response: OrderBatchView | null };
  /** 登记到货用：采购单所在的订货单，已订货还没有订货单的补建一份 */
  'POST /order-batches/for-purchase/:id': { body: Empty; response: OrderBatchView };
  'GET /order-batches/:id': { response: OrderBatchView };
  'PUT /order-batches/:id/schedule': { body: z.input<typeof batchScheduleSchema>; response: OrderBatchView };
  /** 登记到货（由单据流转登记实现） */
  'POST /order-batches/:id/receive': {
    body: z.input<typeof batchReceiveSchema>;
    response: { arrival: A; batch: OrderBatchView; verified: true; summary: string };
  };
};

type SupplierApi = {
  'GET /suppliers': { query?: ListQuery; response: SupplierView[] };
  'GET /suppliers?withMetrics=1': { query?: ListQuery; response: { rows: SupplierView[]; totalRecords: number; metrics: null } };
  /** 这家供应商的采购单（归档的也算，新的在前）：供应商详情打开时读，列表和下拉不带 */
  'GET /suppliers/:id/purchases': { response: SupplierPurchase[] };
  'POST /suppliers': { body: z.input<typeof supplierSchema>; response: SupplierView };
  'PUT /suppliers/:id': { body: Versioned<z.input<typeof supplierSchema>>; response: SupplierView };
};

export type OperationsApi<A extends ApiJson = ApiJson> = SupplierApi & PurchaseApi & StockApi & BatchApi<A>;
