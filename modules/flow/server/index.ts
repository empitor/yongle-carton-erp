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
  arrivalHeads, documentsByPartyName, documentVersions, referencingDocuments, sourceFileNames,
} from './documents/document-lookups.js';
import { orderDocuments } from './documents/order-documents.js';
import { correctDocument, planCorrection } from './correction/correction.js';
import { updateDocumentInfo } from './correction/document-info.js';
import { ProductionCompletion } from './production/batch-completion.js';
import { PurchaseReturns } from './arrival/returns.js';
import { forAssistant } from './assistant/for-assistant.js';
import type { FlowForAssistant } from './sockets/flow-for-assistant.js';
import { forAdmin } from './assistant/for-admin.js';
import type { FlowForAdmin } from './sockets/flow-for-admin.js';
import type { FlowServerForApp } from './sockets/flow-server-for-app.js';
import type { FlowReads } from './sockets/flow-reads.js';
import type { FlowServerForImport } from './sockets/flow-server-for-import.js';
import { flowRouter } from './router.js';
import { FlowService } from './rules/service.js';
import type { FlowServerForOverview } from './sockets/flow-server-for-overview.js';
import type { FlowForDocuments } from './sockets/flow-for-documents.js';
import { WarehouseDaily } from './daily.js';

/** 几家共用的只读窗口（插座 sockets/flow-reads.ts）：财务取数、数据管理、单据导出、识别导入、业务总览 */
export const flowReads: FlowReads = {
  returnRows, hasConfirmedReturn, readReturnLines, documentHeads, documentTexts, reversedArrivalLinks, documentsByIds,
  confirmedFacts, countConfirmed, parentLinks, relatedDocumentIds, arrivalSources, arrivalSourceStates, arrivalSourceFile, deliveryForExport,
  arrivalHeads, documentVersions, referencingDocuments, sourceFileNames,
  documentsByPartyName,
  orderDocuments, changedDocuments,
};

/** 交给识别导入服务端的（插座 sockets/flow-server-for-import.ts）：存原件、写识别结果、按编号读单据 */
export const flowServerForImport: FlowServerForImport = {
  document: (store, id) => new FlowService(store).get(id),
  insertSource,
  updateSourceDocument,
};
export const documentCorrections = { planCorrection, correctDocument, updateDocumentInfo };
export const flowActions = { ProductionCompletion, PurchaseReturns };
/** 给助手用的（插座 sockets/flow-for-assistant.ts）：单据流转的 18 条工具、卡片上的单据、全部单据的版本号、还没核对的单据、库存一致性核对 */
export const flowForAssistant: FlowForAssistant = forAssistant;
/** 交给数据管理服务端的（插座 sockets/flow-for-admin.ts）：读、存、核对撤销取消单据，归档、只改说明，按状态筛单据 */
export const flowForAdmin: FlowForAdmin = forAdmin;
/** 交给装配的（插座 sockets/flow-server-for-app.ts）：挂在 /api/flow 下的单据接口 */
export const flowServerForApp: FlowServerForApp = { router: flowRouter };

/** 交给业务总览服务端的（插座 sockets/flow-server-for-overview.ts）：读单据、仓库日报 */
export const flowServerForOverview: FlowServerForOverview = {
  documents: (store) => new FlowService(store),
  daily: (store) => new WarehouseDaily(store),
};

/** 交给单据导出服务端的（插座 sockets/flow-for-documents.ts）：导出送货单前核对、出库，读单据状态 */
export const flowForDocuments: FlowForDocuments = { documents: (store) => new FlowService(store) };

export { FlowService } from './rules/service.js';
