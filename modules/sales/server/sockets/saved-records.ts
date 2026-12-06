/** 形状（不是插座）：客户、产品、订单保存后交回什么，salesForAdmin 和 salesForImport 的 saveBusinessRecord 共用 */
import type { Customer, Product, TrackedOrder } from '../../shared/index.js';

export type Saved = { customers: Customer; products: Product; orders: TrackedOrder };
