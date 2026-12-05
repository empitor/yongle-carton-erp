// 给别的模块用的订单、客户、产品读取和小函数，合成一个对象经 index.ts 对外（首屏的搜索面板只用 salesCatalog，单独转出）
import { readCatalog } from './catalog-api';
import { findOrders, loadPendingConfirm } from './list-api';
import { ORDER_LINES_TITLE, orderLineAmount, orderLineExtra } from './OrderLinesView';
import { orderStepDialog } from './order-step';
import { changeOrderStatus, readRecord } from './record-api';
import { readListFilters } from './record-filters';
import { salesStatusTone } from './status-tone';

export const salesApi = {
  readCatalog,
  readRecord,
  findOrders,
  changeOrderStatus,
  loadPendingConfirm,
  readListFilters,
  orderStepDialog,
  statusTone: salesStatusTone,
  ORDER_LINES_TITLE,
  orderLineAmount,
  orderLineExtra,
};
