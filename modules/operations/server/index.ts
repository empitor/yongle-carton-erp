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
  batchMembers, emptyRawIds, finishedIdsOfProducts, movementScope, namedVersions, numberedVersions, referenceSnapshots, stockDigestRows,
  orderIdsOfProducts, stockVersionForRaw, versionsFor, negativeStock,
} from './ledger/lookups.js';
import { stockIdsOfParty } from './ledger/party-links.js';
import { unreadableRecords } from './stock-views.js';
import { operationsCards } from './assistant/cards.js';
import { orderBatchTools } from './assistant/order-batch.js';
import { stockMovementTools } from './assistant/stock-movement.js';
import { OperationsService } from './service.js';
import { stockItemBatches } from './stock/stock-batches.js';
import { readBatchSchedule } from './batches/batch-schedule.js';
import type { OperationsForAssistant } from './sockets/operations-for-assistant.js';
import type { OperationsForFlow } from './sockets/operations-for-flow.js';
import type { OperationsForAdmin } from './sockets/operations-for-admin.js';

export const operationsReads = {
  supplierNames, supplierOptions, purchaseLines, adjustmentHeads, adjustmentTexts, latestReversalDates, movements,
  balances, originalMovements, reversalsThrough, adjustmentIdsThrough, maxMovementRowid, deliverySourceIds,
  deliveryTotals, suppliersOfPurchaseLines, purchaseOrderLinks, relatedPurchaseIds, countPurchases, openPurchaseIds,
  purchaseIdsBySupplierName, periodPurchaseIds,
  purchaseLineDocuments, purchaseLineLinks, purchaseLineReceived, batchMembers, stockDigestRows, stockVersionForRaw, versionsFor,
  recentOutboundNotes, sourceMovements, sourceTotals, sourceMovementTotals, kindMovementTotals, orphanMovementTotals,
  ledgerMismatches, emptyRawIds,
  changedAdjustments,
};
/** 给助手用的（插座 sockets/operations-for-assistant.ts）：订货单的 5 条和盘点出入库的工具、卡片上的记录、体检 */
export const operationsForAssistant: OperationsForAssistant = {
  tools: [...orderBatchTools, ...stockMovementTools], cards: operationsCards, unreadableRecords, negativeStock,
};
/** 交给数据管理服务端的（插座 sockets/operations-for-admin.ts）：助手的 records.* 读库存品、流水、采购单，存供应商、采购单、库存品 */
export const operationsForAdmin: OperationsForAdmin = {
  stock: (store) => new OperationsService(store).views,
  entries: (store) => new OperationsService(store),
  movementScope,
  suppliersOfPurchaseLines: (store, lineIds) => suppliersOfPurchaseLines(store.db, lineIds),
  namedVersions,
  numberedVersions,
  stockIdsOfParty,
};
/** 给单据流转服务端的（插座 sockets/operations-for-flow.ts）：删除连带、引用快照、明细归哪张订单，交给助手的工具读库存 */
export const operationsForFlow: OperationsForFlow = {
  lineOrderId, movementDeletion, deletionIds, referenceSnapshots, readBatchSchedule,
  stockItems: (store, ids) => new OperationsService(store).views.items(false, ids),
  stockItem: (store, id) => new OperationsService(store).items(true, id)[0],
  supplierName: (store, id) => new OperationsService(store).supplierName(id, true),
  stockBatches: (store, stockId, options) => stockItemBatches(store, stockId, options),
  finishedStockOfProduct: (store, productId) => new OperationsService(store).finishedStockOfProduct(productId),
  finishedIdsOfProducts, orderIdsOfProducts,
};
export { stockLedger } from './ledger/ledger.js';
export { operationsRegistry, registerBatchExports } from './registry.js';
export { batchNumbers, finishedIdsOfProducts } from './ledger/lookups.js';
export { operationsRouter } from './router.js';
export { OperationsService, OrderBatchService } from './service.js';
