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
import type { SalesForApp } from './sockets/sales-for-app.js';
import type { SalesForOverview } from './sockets/sales-for-overview.js';
import { unassignedProducts } from './products.js';
import { changeOrderStatus } from './order-status.js';
import { createOrder, saveBusinessRecord } from './save-record.js';
import {
  customerPatchInput, deletedSiteIds, duplicateOrderCandidates, historyCustomerIds, orderIdsByStoredNames, orderLinesByIds,
  orderNumberForDeletion, ordersWithPurchaseOrder, referenceSnapshots, todayOrderIds, versionsFor,
} from './read-lookups.js';
import { openOrderCounts, periodOrders } from './order-list.js';
import { orderedProductIds } from './products.js';
import { orderFilterForAdmin } from './order-filter.js';
import { listFields } from './record-lists.js';
import { assertNewProductAllowed, assertPlannedProductsUnique, describeProduct, duplicateCustomers } from './duplicate-records.js';
import { MarkService } from './product-marks.js';

export { sales } from './records.js';
export { salesRegistry } from './registry.js';
export { saveBusinessRecord } from './save-record.js';
export { salesReads } from './read-lookups.js';
import { recomputeOrderTotals, sales, setDerivedOrderStatus } from './records.js';
import { lineShippingProgress, trackOrders, trackedOrder } from './tracked-orders.js';
import type { SalesForFlow } from './sockets/sales-for-flow.js';
import { orderTaxSnapshot } from './order-tax-snapshot.js';
import { priceEdit, productPricePatch } from './price-edit.js';
/**
 * 给单据流转服务端的（插座 sockets/sales-for-flow.ts）：读的给交给助手的送货、生产试算和完工卡片版本戳用；
 * 单据核对、更正、删除读订单明细、版本号和引用快照，送货日报算一行的进度；订单状态写回、合计重算只给订单进度调
 */
export const salesForFlow: SalesForFlow = {
  products: (store) => sales(store).products(),
  customers: (store, ids) => sales(store).customers(true, ids),
  trackedOrders: (store, ids) => trackOrders(store, sales(store).ordersByIds(ids)),
  setDerivedOrderStatus: (store, id, status) => setDerivedOrderStatus(store, id, status),
  recomputeOrderTotals: (store) => recomputeOrderTotals(store),
  orderTaxSnapshot,
  orderLinesByIds, versionsFor, referenceSnapshots, deletedSiteIds, lineShippingProgress,
};
/** 给助手用的（插座 sockets/sales-for-assistant.ts）：唛头的三条工具（marks.*），卡片上的客户、产品、订单，体检读没定客户的产品 */
export const salesForAssistant: SalesForAssistant = { tools: markTools, cards: salesCards, unassignedProducts };
/**
 * 交给识别导入服务端的（插座 sockets/sales-for-import.ts）：订单导入读档案和导入出来的订单，正式导入的保存入口，
 * 建客户、产品前的查重，导入前找可能重复的订单、按客户订单号和历史客户名找
 */
export const salesForImport: SalesForImport = {
  records: sales,
  trackedOrder,
  saveBusinessRecord,
  duplicateCustomers,
  assertNewProductAllowed,
  assertPlannedProductsUnique,
  describeProduct,
  duplicateOrderCandidates, ordersWithPurchaseOrder, historyCustomerIds, orderNumberForDeletion,
};
/**
 * 交给数据管理服务端的（插座 sockets/sales-for-admin.ts）：助手的 records.* 读订单、改订单状态、经唯一保存入口存客户产品订单，
 * 按发货进度、范围、状态筛订单，记录搜索按订单上存的名字找、产品下过单没有
 */
export const salesForAdmin: SalesForAdmin = {
  orders: sales,
  changeOrderStatus,
  saveBusinessRecord,
  customerPatchInput,
  orderIdsByStoredNames,
  orderedProductIds,
  priceEdit,
  productPricePatch,
  ...orderFilterForAdmin,
};
/** 交给业务总览服务端的（插座 sockets/sales-for-overview.ts）：订单关联记录里的唛头，经营概况读地址参数和这段时间的订单、待办逾期张数，今日页的订单编号 */
export const salesForOverview: SalesForOverview = {
  productMarks: (store, productIds) => new MarkService(store).listForProducts(productIds),
  listFields,
  periodOrders, openOrderCounts, todayOrderIds,
};
/** 交给装配的（插座 sockets/sales-for-app.ts）：档案和订单、产品唛头两组地址（都挂在 /api 下），收件箱从收件新建订单 */
export const salesForApp: SalesForApp = { recordsRouter, marksRouter, createOrder };
