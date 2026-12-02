// 登记采购库存的删除、初始化、记录读取以及库存品的归档拦截。
import './deletion.js';
import './ledger/rehearsal-observation.js';
import './sales-hooks.js';
import './core-hooks.js';
import { balances } from './ledger/read-balances.js';
import {
  adjustmentHeads, adjustmentIdsThrough, adjustmentTexts, deliverySourceIds, deliveryTotals, latestReversalDates,
  maxMovementRowid, movements, originalMovements, recentOutboundNotes, reversalsThrough, sourceMovements, sourceTotals,
} from './ledger/read-movements.js';
import { supplierNames, supplierOptions } from './ledger/read-parties.js';
import {
  archivedPurchaseIds, countPurchases, purchaseLineDocuments, purchaseLineLinks, purchaseLineReceived,
  purchaseLines, purchaseOrderLinks, relatedPurchaseIds, suppliersOfPurchaseLines,
} from './ledger/read-purchases.js';
import { batchMembers, stockDigestRows, stockVersionForRaw, versionsFor } from './ledger/lookups.js';

export const operationsReads = {
  supplierNames, supplierOptions, purchaseLines, adjustmentHeads, adjustmentTexts, latestReversalDates, movements,
  balances, originalMovements, reversalsThrough, adjustmentIdsThrough, maxMovementRowid, deliverySourceIds,
  deliveryTotals, suppliersOfPurchaseLines, archivedPurchaseIds, purchaseOrderLinks, relatedPurchaseIds, countPurchases,
  purchaseLineDocuments, purchaseLineLinks, purchaseLineReceived, batchMembers, stockDigestRows, stockVersionForRaw, versionsFor,
  recentOutboundNotes, sourceMovements, sourceTotals,
};
export { readBatchSchedule } from './batches/batch-schedule.js';
export { stockLedger } from './ledger/ledger.js';
export { operationsRegistry } from './registry.js';
export {
  batchNumbers,
  finishedIdsOfProducts,
  movementScope,
  namedVersions,
  negativeStock,
  numberedVersions,
  orderIdsOfProducts,
  stockVersions,
} from './ledger/lookups.js';
export { stockIdsOfParty } from './ledger/party-links.js';
export { lineOrderId } from './ledger/purchase-rows.js';
export { operationsRouter } from './router.js';
export { OperationsService, OrderBatchService } from './service.js';
