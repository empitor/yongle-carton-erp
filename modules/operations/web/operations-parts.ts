// 给别的模块嵌的采购库存小件：出入库窗、订货单按钮、订货单的一行和排到货的草稿、状态颜色、按产品找成品，
// 合成插座值经 index.ts 对外；只在按需加载的页面里用
import { BatchReceiveButton, OrderBatchButton } from './BatchCard';
import { rowDrafts, scheduleBody, scheduleProblem } from './BatchSchedule';
import { MovementDialog } from './MovementDialog';
import OrderSheetRow from './OrderSheetRow';
import type { OperationsParts } from './sockets/operations-parts';
import { operationsStatusTone } from './status-tone';
import { finishedStockByProduct } from './stock-lookup';

export const operationsParts: OperationsParts = {
  // 出入库 / 盘点只有这一个窗口：库存页和数据管理都打开它
  MovementDialog,
  BatchReceiveButton,
  OrderBatchButton,
  OrderSheetRow,
  rowDrafts,
  scheduleBody,
  scheduleProblem,
  statusTone: operationsStatusTone,
  finishedStockByProduct,
};
