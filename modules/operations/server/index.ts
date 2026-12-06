// 登记采购库存的删除、初始化、记录读取以及库存品的归档拦截。
import { deletionIds, movementDeletion } from './deletion.js';
import './ledger/rehearsal-observation.js';
import './ledger/deletion-inventory.js';
import './sales-hooks.js';
import './core-hooks.js';
import { changedAdjustments } from './ledger/adjustment-changes.js';
import { balances } from './ledger/read-balances.js';
import { kindMovementTotals, ledgerMismatches, orphanMovementTotals, sourceMovementTotals } from './ledger/ledger-checks.js';
import {
  adjustmentHeads, adjustmentIdsThrough, adjustmentTexts, deliverySourceIds, deliveryTotals, latestReversalDates,
  maxMovementRowid, movements, originalMovements, recentOutboundNotes, reversalsThrough, sourceMovements, sourceTotals,
} from './ledger/read-movements.js';
import { supplierNames, supplierOptions } from './ledger/read-parties.js';
import { lineOrderId } from './ledger/purchase-rows.js';
import {
  countPurchases, openPurchaseIds, purchaseLineDocuments, purchaseLineLinks, purchaseLineReceived,
  purchaseIdsBySupplierName, purchaseLines, purchaseOrderLinks, periodPurchaseIds, relatedPurchaseIds, suppliersOfPurchaseLines,
} from './ledger/read-purchases.js';
import {
  batchMembers, batchNumbers, emptyRawIds, finishedIdsOfProducts, movementScope, namedVersions, numberedVersions, referenceSnapshots, stockDigestRows,
  orderIdsOfProducts, stockVersionForRaw, versionsFor, negativeStock,
} from './ledger/lookups.js';
import { stockIdsOfParty } from './ledger/party-links.js';
import { unreadableRecords } from './stock-views.js';
import { operationsCards } from './assistant/cards.js';
import { orderBatchTools } from './assistant/order-batch.js';
import { stockMovementTools } from './assistant/stock-movement.js';
import { OperationsService, OrderBatchService } from './service.js';
import { stockItemBatches } from './stock/stock-batches.js';
import { readBatchSchedule } from './batches/batch-schedule.js';
import { defaultSchedule, dueSegments, purchaseLinesOf, toScheduleEntries } from './batches/schedule.js';
import type { OperationsForAssistant } from './sockets/operations-for-assistant.js';
import type { OperationsForFlow } from './sockets/operations-for-flow.js';
import type { OperationsForAdmin } from './sockets/operations-for-admin.js';
import type { OperationsForApp } from './sockets/operations-for-app.js';
import type { OperationsForOverview } from './sockets/operations-for-overview.js';
import type { OperationsForDocuments } from './sockets/operations-for-documents.js';
import type { OperationsForFinanceFacts } from './sockets/operations-for-finance-facts.js';
import { operationsRouter } from './router.js';
import { registerBatchExports, registerFlow } from './registry.js';
import { stockLedger } from './ledger/ledger.js';

/** 交给财务取数服务端的（插座 sockets/operations-for-finance-facts.ts）：供应商、采购明细，流水和结余、冲回、盘点、送货出库 */
export const operationsForFinanceFacts: OperationsForFinanceFacts = {
  supplierNames, supplierOptions, purchaseLines, adjustmentHeads, adjustmentTexts, latestReversalDates, movements,
  balances, originalMovements, reversalsThrough, adjustmentIdsThrough, maxMovementRowid, deliverySourceIds,
  deliveryTotals, changedAdjustments,
};
/** 给助手用的（插座 sockets/operations-for-assistant.ts）：订货单的 5 条和盘点出入库的工具、卡片上的记录、体检 */
export const operationsForAssistant: OperationsForAssistant = {
  tools: [...orderBatchTools, ...stockMovementTools], cards: operationsCards, unreadableRecords, negativeStock,
};
/** 交给数据管理服务端的（插座 sockets/operations-for-admin.ts）：助手的 records.* 读库存品、流水、采购单，存供应商、采购单、库存品，按供应商名搜采购单 */
export const operationsForAdmin: OperationsForAdmin = {
  stock: (store) => new OperationsService(store).views,
  entries: (store) => new OperationsService(store),
  movementScope,
  batchNumbers,
  suppliersOfPurchaseLines: (store, lineIds) => suppliersOfPurchaseLines(store.db, lineIds),
  namedVersions,
  numberedVersions,
  stockIdsOfParty,
  purchaseIdsBySupplierName,
  supplierNames, purchaseLines, relatedPurchaseIds, stockDigestRows,
};
/**
 * 给单据流转服务端的（插座 sockets/operations-for-flow.ts）：删除连带、引用快照、明细归哪张订单，交给助手的工具读库存，
 * 按库读采购明细、来源流水和体检合计，写流水和版本号；启动时登记单据事实和连带
 */
export const operationsForFlow: OperationsForFlow = {
  lineOrderId, movementDeletion, deletionIds, referenceSnapshots, readBatchSchedule,
  stockItems: (store, ids) => new OperationsService(store).views.items(false, ids),
  stockItem: (store, id) => new OperationsService(store).items(true, id)[0],
  supplierName: (store, id) => new OperationsService(store).supplierName(id, true),
  stockBatches: (store, stockId, options) => stockItemBatches(store, stockId, options),
  finishedStockOfProduct: (store, productId) => new OperationsService(store).finishedStockOfProduct(productId),
  finishedIdsOfProducts, orderIdsOfProducts,
  stock: (store) => new OperationsService(store),
  batches: (store) => new OrderBatchService(store),
  purchaseLineDocuments, purchaseLineLinks, purchaseLineReceived, batchMembers, stockVersionForRaw, versionsFor,
  recentOutboundNotes, sourceMovements, sourceTotals, sourceMovementTotals, kindMovementTotals, orphanMovementTotals,
  ledgerMismatches,
  supplierNames, purchaseLines, relatedPurchaseIds, stockDigestRows,
  ledger: stockLedger,
  registerFlow: (hooks) => registerFlow(hooks),
};
/** 交给装配的（插座 sockets/operations-for-app.ts）：挂在 /api 下的采购库存接口 */
export const operationsForApp: OperationsForApp = { router: operationsRouter };
/** 交给业务总览服务端的（插座 sockets/operations-for-overview.ts）：首页和工作台的库存、流水、采购单，没到齐的订货单，产品的成品库存，采购单张数和编号 */
export const operationsForOverview: OperationsForOverview = {
  stock: (store) => new OperationsService(store),
  openBatches: (store) => new OrderBatchService(store).open(),
  dueSegments,
  finishedIdsOfProducts,
  purchaseOrderLinks, countPurchases, openPurchaseIds, periodPurchaseIds, emptyRawIds, relatedPurchaseIds,
};
/**
 * 交给单据导出服务端的（插座 sockets/operations-for-documents.ts）：导出订货单读采购单和订货单、合单、占号、交付完成；
 * 启动时登记订货单来源导出
 */
export const operationsForDocuments: OperationsForDocuments = {
  stock: (store) => new OperationsService(store),
  batches: (store) => new OrderBatchService(store),
  purchaseLinesOf,
  defaultSchedule,
  toScheduleEntries,
  batchNumbers,
  registerBatchExports: (hooks) => registerBatchExports(hooks),
};
export { OperationsService, OrderBatchService } from './service.js';
