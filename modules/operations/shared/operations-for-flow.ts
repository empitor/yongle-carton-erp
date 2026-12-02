import { lineMoney, purchaseLineAmount, sheetArea } from './operations.js';
import { allocateReceipt, batchReceiveSchema } from './order-batch.js';
import { planDate, shiftDate } from './schedule.js';
import { orderBatchViewSchema } from './stock-flow-views.js';

export const operationsForFlow = {
  allocateReceipt,
  batchReceiveSchema,
  lineMoney,
  orderBatchViewSchema,
  planDate,
  purchaseLineAmount,
  sheetArea,
  shiftDate,
};
