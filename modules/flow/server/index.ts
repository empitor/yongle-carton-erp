// 登记单据的删除、初始化和归档规则，以及客户产品订单、采购库存所需的单据钩子。
import './deletion.js';
import './documents/rehearsal-observation.js';
import './sales-hooks.js';
import './operations-hooks.js';
import './core-hooks.js';
import {
  documentHeads, documentTexts, documentsByIds, reversedArrivalLinks, confirmedFacts, countConfirmed, parentLinks, relatedDocumentIds,
} from './documents/read-documents.js';
import { changedDocuments } from './documents/source-changes.js';
import { deliveryForExport } from './delivery/line-facts.js';
import { arrivalSourceFile, arrivalSources, arrivalSourceStates, insertSource, updateSourceDocument } from './documents/sources.js';
import { hasConfirmedReturn, readReturnLines, returnRows } from './documents/read-returns.js';
import {
  arrivalHeads, documentsByPartyName, documentVersions, pendingCompletionVersions, referencingDocuments, sourceFileNames,
} from './documents/document-lookups.js';
import { orderDocuments } from './documents/order-documents.js';
import { correctDocument, planCorrection } from './correction/correction.js';
import { updateDocumentInfo } from './correction/document-info.js';
import { ProductionCompletion } from './production/batch-completion.js';
import { PurchaseReturns } from './arrival/returns.js';
import { inventoryConsistency } from './rules/inventory-check.js';
import { forAssistant } from './assistant/for-assistant.js';
import type { FlowForAssistant } from './sockets/flow-for-assistant.js';
import { forAdmin } from './assistant/for-admin.js';
import type { FlowForAdmin } from './sockets/flow-for-admin.js';

export const flowReads = {
  returnRows, hasConfirmedReturn, readReturnLines, documentHeads, documentTexts, reversedArrivalLinks, documentsByIds,
  confirmedFacts, countConfirmed, parentLinks, relatedDocumentIds, arrivalSources, arrivalSourceStates, arrivalSourceFile, deliveryForExport,
  arrivalHeads, documentVersions, pendingCompletionVersions, referencingDocuments, sourceFileNames, inventoryConsistency,
  documentsByPartyName,
  orderDocuments, changedDocuments,
};

export const flowSources = { insertSource, updateSourceDocument };
export const documentCorrections = { planCorrection, correctDocument, updateDocumentInfo };
export const flowActions = { ProductionCompletion, PurchaseReturns };
/** 给助手用的（插座 sockets/flow-for-assistant.ts）：单据流转的 18 条工具、更正卡片的几行、还没核对的单据、库存一致性核对 */
export const flowForAssistant: FlowForAssistant = forAssistant;
/** 交给数据管理服务端的（插座 sockets/flow-for-admin.ts）：助手的 records.* 读、存单据，按状态筛单据 */
export const flowForAdmin: FlowForAdmin = forAdmin;

export { archiveFlowDocuments } from './documents/archive.js';
export { WarehouseDaily } from './daily.js';
export { flowRouter } from './router.js';
export { FlowService } from './rules/service.js';
