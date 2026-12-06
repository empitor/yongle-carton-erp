// 给业务总览（今日页、总览、相关业务）的订单件，合成插座值经 index.ts 对外
import { loadPendingConfirm } from './list-api';
import { orderStepDialog } from './order-step';
import { MarkCards } from './ProductMarks';
import { changeOrderStatus } from './record-api';
import { readListFilters } from './record-filters';
import type { SalesForOverview } from './sockets/sales-for-overview';
import { salesStatusTone } from './status-tone';

export const salesForOverview: SalesForOverview = {
  readListFilters,
  loadPendingConfirm,
  changeOrderStatus,
  orderStepDialog,
  statusTone: salesStatusTone,
  MarkCards,
};
