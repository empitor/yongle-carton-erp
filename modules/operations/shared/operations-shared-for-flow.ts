// 共用层交给单据流转的采购到货和金额小件（分批收货、金额和面积、排期日期、到货视图结构），前后端都用，和服务端插座 operationsForFlow 是两样东西。
import { MONEY_DECIMALS } from './limits.js';
import { lineMoney, purchaseLineAmount, sheetArea } from './operations.js';
import { allocateReceipt, batchReceiveSchema } from './order-batch.js';
import { NO_DUE_DATE, planDate, shiftDate } from './schedule.js';
import { orderBatchViewSchema, receiptHeadSchema, receiptLineSchema, reversalRecordSchema } from './stock-flow-views.js';

export const operationsSharedForFlow = {
  allocateReceipt,
  batchReceiveSchema,
  lineMoney,
  MONEY_DECIMALS,
  NO_DUE_DATE,
  orderBatchViewSchema,
  planDate,
  purchaseLineAmount,
  receiptHeadSchema,
  receiptLineSchema,
  reversalRecordSchema,
  sheetArea,
  shiftDate,
};
