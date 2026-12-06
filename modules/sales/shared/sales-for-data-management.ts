import { blankCustomerSite, statuses } from './domain.js';
import { PRODUCT_CUSTOMER_LOCKED } from './product-details.js';
import { TAX_PERCENT_STEP, costCents, costYuan } from './order-cost.js';

/** 数据管理编辑订单、产品、客户要的：空厂区、产品换不了客户的说法、订单状态，预估成本元和分互换、税率步长 */
export const salesForDataManagement = { blankCustomerSite, PRODUCT_CUSTOMER_LOCKED, statuses, costCents, costYuan, TAX_PERCENT_STEP };
