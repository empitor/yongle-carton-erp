import './deletion.js';
import './rehearsal-observation.js';
import './marks-deletion.js';
import './core-hooks.js';
import { recordsRouter } from './records-router.js';
import { marksRouter } from './mark-router.js';
import { sales } from './records.js';
import { trackedOrder } from './tracked-orders.js';
import type { SalesForImport } from './sockets/sales-for-import.js';

export { sales, setDerivedOrderStatus, recomputeOrderTotals } from './records.js';
export { unassignedProducts } from './products.js';
export { assertNewProductAllowed, assertPlannedProductsUnique, describeProduct, duplicateCustomers } from './duplicate-records.js';
export type { DuplicateRecord } from './duplicate-records.js';
export { salesRegistry } from './registry.js';
export type { MaterialProgress, OrderEditCheck } from './registry.js';
export { createOrder, saveBusinessRecord } from './save-record.js';
export { changeOrderStatus } from './order-status.js';
export { trackedOrder, trackOrders } from './tracked-orders.js';
export { listFields } from './record-lists.js';
export { salesReads } from './read-lookups.js';
/** 装配挂的两组地址（server/app.ts，都挂在 /api 下）：档案和订单、产品唛头 */
export const salesRouters = { recordsRouter, marksRouter };
export { MarkService } from './product-marks.js';
/** 交给识别导入服务端的读法（插座 sockets/sales-for-import.ts） */
export const salesForImport: SalesForImport = { records: sales, trackedOrder };
