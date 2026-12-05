import { MAX_ORDER_LINES, lineSchema, plannedOrderSchema } from './domain.js';
import { fieldRegistry } from '../../core/shared/index.js';
import { orderTaxRateHint } from './order-tax.js';
import {
  MAX_CM_DIMENSION, formatDimensions, hasCompleteProductIdentity, productIdentityParts, productNotices,
  sameProductInBatch, uniqueMessages,
} from './product-details.js';

export const salesForImport = {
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
