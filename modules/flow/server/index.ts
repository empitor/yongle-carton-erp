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
import { financeContract } from './documents/finance-source.js';
import { deliveryForExport } from './delivery/line-facts.js';
import { arrivalSourceFile, arrivalSources, arrivalSourceStates, insertSource, updateSourceDocument } from './documents/sources.js';
import { hasConfirmedReturn, readReturnLines, returnRows } from './documents/read-returns.js';
import {
  arrivalHeads, referencingDocuments,
} from './documents/document-lookups.js';
import { orderDocuments } from './documents/order-documents.js';
import { correctDocument, planCorrection } from './correction/correction.js';
import { ProductionCompletion } from './production/batch-completion.js';
import { PurchaseReturns } from './arrival/returns.js';
import { forAssistant } from './assistant/for-assistant.js';
import type { FlowForAssistant } from './sockets/flow-for-assistant.js';
import { archiveDocuments, forAdmin } from './assistant/admin-records.js';
import { updateDocumentInfo } from './correction/document-info.js';
import type { FlowForAdmin } from './sockets/flow-for-admin.js';
import type { FlowForApp } from './sockets/flow-for-app.js';
import type { FlowForFinanceFacts } from './sockets/flow-for-finance-facts.js';
import type { FlowForImport } from './sockets/flow-for-import.js';
import { flowRouter } from './router.js';
import { FlowService } from './rules/service.js';
import type { FlowForOverview } from './sockets/flow-for-overview.js';
import type { FlowForDocuments } from './sockets/flow-for-documents.js';
import { WarehouseDaily } from './daily.js';

/** 交给财务取数服务端的（插座 sockets/flow-for-finance-facts.ts）：单据表头和原文、改过的单据、采购退货，单据和财务之间的约定 */
export const flowForFinanceFacts: FlowForFinanceFacts = {
  returnRows, hasConfirmedReturn, readReturnLines, documentHeads, documentTexts, reversedArrivalLinks, documentsByIds,
  changedDocuments, financeContract,
};

/** 交给识别导入服务端的（插座 sockets/flow-for-import.ts）：存原件、写识别结果、读原件和识别进度，按编号读单据和到货单表头 */
export const flowForImport: FlowForImport = {
  document: (store, id) => new FlowService(store).get(id),
  insertSource,
  updateSourceDocument,
  arrivalSources, arrivalSourceStates, arrivalSourceFile, arrivalHeads,
};
/** 给测试和脚本的：更正单据、只改说明（业务模块不用这个，各经自己的插座拿） */
export const documentCorrections = { planCorrection, correctDocument, updateDocumentInfo };
/** 给测试和脚本的：登记完工、采购退货、单据归档恢复（和页面同一份做法） */
export const flowActions = {
  ProductionCompletion, PurchaseReturns,
  archiveDocuments,
};
/** 给助手用的（插座 sockets/flow-for-assistant.ts）：单据流转的 18 条工具、卡片上的单据、全部单据的版本号、还没核对的单据、库存一致性核对 */
export const flowForAssistant: FlowForAssistant = forAssistant;
/**
 * 交给数据管理服务端的（插座 sockets/flow-for-admin.ts）：四种单据的记录适配（assistant/admin-records.ts），流水来源单据上的客户、供应商，
 * 全站记录种类和中文名
 */
export const flowForAdmin: FlowForAdmin = forAdmin;
/** 交给装配的（插座 sockets/flow-for-app.ts）：挂在 /api/flow 下的单据接口 */
export const flowForApp: FlowForApp = { router: flowRouter };

/** 交给业务总览服务端的（插座 sockets/flow-for-overview.ts）：读单据、仓库日报，金额和张数、单据关联 */
export const flowForOverview: FlowForOverview = {
  documents: (store) => new FlowService(store),
  daily: (store) => new WarehouseDaily(store),
  confirmedFacts, countConfirmed, parentLinks, relatedDocumentIds, orderDocuments, referencingDocuments,
};

/** 交给单据导出服务端的（插座 sockets/flow-for-documents.ts）：送货单导出的内容，导出前核对、出库，读单据状态 */
export const flowForDocuments: FlowForDocuments = { documents: (store) => new FlowService(store), deliveryForExport };

export { FlowService } from './rules/service.js';
