import type { Store } from '../../../core/server/index.js';
import { operationsForFlow } from '../../../operations/server/index.js';

/*
 * 库存窗口：单据流转用采购库存的服务端只经这个文件（插座 operationsForFlow），别的文件按用途从这里取。
 * 只露单据流转真在用的读写；启动时登记单据事实和连带的 operationsForFlow.registerFlow 只由 ../operations-hooks.ts 直接调。
 * 检查 tests/checks/module-socket-windows.test.ts 守着（窗口登记在 module-socket-windows.ts 的 socketWindows）：
 * 单据流转里只有这里和 operations-hooks.ts 引采购库存的服务端出口。
 */

type Stock = ReturnType<typeof operationsForFlow.stock>;

/** 读库存：库存品基本视图和结余、产品的成品库存、采购单、供应商名、到货原材料会入哪个、成品分批，订货单、库存品、采购单的完整视图 */
type StockReads = Pick<
  Stock, 'items' | 'balance' | 'productStock' | 'purchases' | 'supplierName' | 'rawStockMatch' | 'stockItemBatches' | 'views'
>;
/** 按这次的业务库读库存（读法和库存页同一份） */
export const stockReads = (store: Store): StockReads => operationsForFlow.stock(store);
/** 完工、到货没选库存品时入哪个：没有就建、归档了就恢复（写库存品档案和审计） */
export const stockItemsToFill = (store: Store): Pick<Stock, 'finishedStockFor' | 'rawStockFor'> => operationsForFlow.stock(store);
/** 库存品（采购库存读出来的基本视图：结余、在途） */
export type StockItemRow = ReturnType<StockReads['items']>[number];

/** 登记到货、核对到货单要的订货单读法和补建 */
export const orderBatches = (store: Store) => operationsForFlow.batches(store);
/** 订货单的读法和补建 */
export type OrderBatches = ReturnType<typeof orderBatches>;
/** 订货单存的到货安排、订货单里有哪些采购单、订货单号 */
export const { readBatchSchedule, batchMembers, batchNumbers } = operationsForFlow;

/** 采购明细：归哪张订单、原文、挂的库存品和订单、已到货缓存，明细本身，供应商名，有关的采购单 */
export const {
  lineOrderId, purchaseLineDocuments, purchaseLineLinks, purchaseLineReceived, purchaseLines, supplierNames, relatedPurchaseIds,
} = operationsForFlow;

/** 读流水：来源下的流水、一张单据按库存品的合计、最近的出库备注 */
export const { sourceMovements, sourceTotals, recentOutboundNotes } = operationsForFlow;
/** 来源下的一笔流水 */
export type SourceMovement = ReturnType<typeof sourceMovements>[number];
/** 体检：按来源合计的流水、没挂单据的流水、逐笔重算对不上的库存品 */
export const { sourceMovementTotals, kindMovementTotals, orphanMovementTotals, ledgerMismatches } = operationsForFlow;

/** 预览摘要：引用记录的快照、原材料库存品和档案的版本号 */
export const { referenceSnapshots, stockVersionForRaw, versionsFor } = operationsForFlow;
/** 删单据时流水怎么连带、这次删掉的库存品、供应商、采购单、采购明细编号 */
export const { movementDeletion, deletionIds } = operationsForFlow;

/** 交给助手的工具（库存品、供应商名、成品分批经 stockReads 读）：产品的成品库存、订了产品的订单、库存品摘要 */
export const { finishedStockOfProduct, finishedIdsOfProducts, orderIdsOfProducts, stockDigestRows } = operationsForFlow;

/** 写库存：流水、结余、修订、改挂，库存品、采购单、订货单的版本号，采购明细的关联、已到货和内容（都在调用方的事务里） */
export const {
  maxUnits: maxStockUnits, insertMovement, rebalanceMovements, recordMovementRevision, relinkMovement, detachPurchaseLineMovements,
  alignPurchaseLinesForStock, touchStockItems, touchPurchases, touchOrderBatch, setPurchaseLineStock, setPurchaseLineReceived,
  resetPurchaseLineReceived, readPurchaseLineDocument,
} = operationsForFlow.ledger;

/** 单据流转登记给采购库存的完工单事实（operations-hooks.ts 登记） */
export type ProductionFacts = Parameters<typeof operationsForFlow.registerFlow>[0]['productionFacts'];
