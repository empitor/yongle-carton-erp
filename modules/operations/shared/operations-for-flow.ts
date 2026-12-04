import { MONEY_DECIMALS } from './limits.js';
import { lineMoney, purchaseLineAmount, sheetArea } from './operations.js';
import { allocateReceipt, batchReceiveSchema } from './order-batch.js';
import { NO_DUE_DATE, planDate, shiftDate } from './schedule.js';
import { orderBatchViewSchema, receiptHeadSchema, receiptLineSchema, reversalRecordSchema } from './stock-flow-views.js';

export const operationsForFlow = {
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
