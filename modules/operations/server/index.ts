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
  batchMembers, emptyRawIds, movementScope, namedVersions, numberedVersions, referenceSnapshots, stockDigestRows,
  stockVersionForRaw, stockVersions, versionsFor,
} from './ledger/lookups.js';
import { unreadableRecords } from './stock-views.js';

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
export const operationsForAssistant = { movementScope, namedVersions, numberedVersions, stockVersions, unreadableRecords };
export const operationsForFlow = { lineOrderId, movementDeletion, deletionIds, referenceSnapshots };
export { readBatchSchedule } from './batches/batch-schedule.js';
export { stockLedger } from './ledger/ledger.js';
export { operationsRegistry, registerBatchExports } from './registry.js';
export {
  batchNumbers,
  finishedIdsOfProducts,
  negativeStock,
  orderIdsOfProducts,
} from './ledger/lookups.js';
export { stockIdsOfParty } from './ledger/party-links.js';
export { operationsRouter } from './router.js';
export { OperationsService, OrderBatchService } from './service.js';
