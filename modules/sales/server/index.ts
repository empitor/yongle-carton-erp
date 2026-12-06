import './deletion.js';
import './rehearsal-observation.js';
import './marks-deletion.js';
import './core-hooks.js';
import { recordsRouter } from './records-router.js';
import { marksRouter } from './mark-router.js';
import { markTools } from './mark-tools.js';
import { salesCards } from './record-cards.js';
import type { SalesForAssistant } from './sockets/sales-for-assistant.js';
import type { SalesForImport } from './sockets/sales-for-import.js';
import type { SalesForAdmin } from './sockets/sales-for-admin.js';
import { unassignedProducts } from './products.js';
import { changeOrderStatus } from './order-status.js';
import { saveBusinessRecord } from './save-record.js';
import { salesReads } from './read-lookups.js';
import { orderFilterForAdmin } from './order-filter.js';

export { sales, setDerivedOrderStatus, recomputeOrderTotals } from './records.js';
export { assertNewProductAllowed, assertPlannedProductsUnique, describeProduct, duplicateCustomers } from './duplicate-records.js';
export type { DuplicateRecord } from './duplicate-records.js';
export { salesRegistry } from './registry.js';
export type { MaterialProgress, OrderEditCheck } from './registry.js';
export { createOrder, saveBusinessRecord } from './save-record.js';
export { trackOrders } from './tracked-orders.js';
export { listFields } from './record-lists.js';
export { salesReads } from './read-lookups.js';
/** 装配挂的两组地址（server/app.ts，都挂在 /api 下）：档案和订单、产品唛头 */
export const salesRouters = { recordsRouter, marksRouter };
export { MarkService } from './product-marks.js';
import { sales } from './records.js';
import { trackOrders, trackedOrder } from './tracked-orders.js';
import type { SalesForFlow } from './sockets/sales-for-flow.js';
/** 给单据流转服务端的只读（插座 sockets/sales-for-flow.ts）：交给助手的送货、生产试算和完工卡片版本戳用 */
export const salesForFlow: SalesForFlow = {
  products: (store) => sales(store).products(),
  customers: (store, ids) => sales(store).customers(true, ids),
  trackedOrders: (store, ids) => trackOrders(store, sales(store).ordersByIds(ids)),
};
/** 给助手用的（插座 sockets/sales-for-assistant.ts）：唛头的三条工具（marks.*），卡片上的客户、产品、订单，体检读没定客户的产品 */
export const salesForAssistant: SalesForAssistant = { tools: markTools, cards: salesCards, unassignedProducts };
/** 交给识别导入服务端的读法（插座 sockets/sales-for-import.ts）：识别导入的订单导入命令读档案和导入出来的订单 */
export const salesForImport: SalesForImport = { records: sales, trackedOrder };
/**
 * 交给数据管理服务端的（插座 sockets/sales-for-admin.ts）：助手的 records.* 读订单、改订单状态、经唯一保存入口存客户产品订单，
 * 按发货进度、范围、状态筛订单
 */
export const salesForAdmin: SalesForAdmin = {
  orders: sales,
  changeOrderStatus,
  saveBusinessRecord,
  customerPatchInput: salesReads.customerPatchInput,
  ...orderFilterForAdmin,
};
