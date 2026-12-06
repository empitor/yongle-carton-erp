import { salesForFlow as salesForFlowSocket } from '../../../sales/server/index.js';

/*
 * 客户产品订单窗口：单据流转用插座 salesForFlow 只经这个文件，别的文件从这里取；只露真在用的成员。
 * 检查 tests/checks/module-socket-windows.test.ts 守着（窗口登记在 module-socket-windows.ts 的 socketWindows）。
 */
const {
  customerNames, deletedSiteIds, deletionIds, fulfillmentSummary, lineShippingProgress, orderLinesByIds,
  orderTaxSnapshot, records, referenceSnapshots, trackedOrders, versionsFor,
} = salesForFlowSocket;
export const salesForFlow = {
  customerNames, deletedSiteIds, deletionIds, fulfillmentSummary, lineShippingProgress, orderLinesByIds,
  orderTaxSnapshot, records, referenceSnapshots, trackedOrders, versionsFor,
};
