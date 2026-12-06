// 库存品、订货单的基本视图和取订货单行要的采购单（纯形状，没有插座值）：插座 operationsForFlow、operationsForDocuments、
// operationsForOverview、operationsRegistry、stockLedger 和本模块实现都从这里引。栏目在共用层（modules/operations/shared/operations-views.ts
// 的 stockItemHead、stockItemTail、orderBatchHead、orderBatchTail），接口回答的完整视图在两段中间再插几项。
import type { z } from 'zod';
import type { orderBatchHead, orderBatchTail, stockItemHead, stockItemTail } from '../../shared/operations-views.js';
import type { BatchSourceLine } from '../../shared/order-batch.js';

/** 库存品的基本视图：没有已安排、可用（那是单据的内容） */
export type StockItemBaseView = z.output<z.ZodObject<typeof stockItemHead & typeof stockItemTail>>;
/** 订货单的基本视图：没有按它登记的到货单 */
export type OrderBatchBaseView = z.output<z.ZodObject<typeof orderBatchHead & typeof orderBatchTail>>;

/** 采购单视图的一行：订购、已到的千分整数可能是数字或文字，这里统一换成数字 */
type PurchaseLineFields = Omit<BatchSourceLine, 'purchaseId' | 'purchaseNumber' | 'purchaseOrderDate' | 'quantityUnits' | 'receivedUnits'> & {
  quantityUnits?: unknown;
  receivedUnits?: unknown;
};
/** 取订货单行要的采购单：单号、下单日期、明细（服务端 purchaseLinesOf 按它取行；插座按它写参数） */
export type PurchaseLinesSource = { id: number; number: string; orderDate: string; lines: readonly PurchaseLineFields[] };
