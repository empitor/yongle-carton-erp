// 共用层交给识别导入的（前后端都用的订单明细结构、产品认法、税率提示），和服务端插座 salesForImport 是两样东西。
import { MAX_ORDER_LINES, lineSchema, plannedOrderSchema } from './domain.js';
import { fieldRegistry } from '../../core/shared/index.js';
import { orderTaxRateHint } from './order-tax.js';
import {
  MAX_CM_DIMENSION, formatDimensions, hasCompleteProductIdentity, productIdentityParts, productNotices,
  sameProductInBatch, uniqueMessages,
} from './product-details.js';

export const salesSharedForImport = {
  MAX_CM_DIMENSION,
  MAX_ORDER_LINES,
  formatDimensions,
  hasCompleteProductIdentity,
  lineSchema,
  orderTaxRateHint,
  plannedOrderSchema,
  productIdentityParts,
  productNotices,
  sameProductInBatch,
  uniqueMessages,
  unitLabel: fieldRegistry.unitLabel,
};
