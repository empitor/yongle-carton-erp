import { MAX_ORDER_LINES, lineSchema, plannedOrderSchema } from './domain.js';
import { fieldName, unitLabel } from './field-names.js';
import {
  MAX_CM_DIMENSION, dimensionValueSchema, hasCompleteProductIdentity, productIdentityParts, productNotices, uniqueMessages,
} from './product-details.js';

export const salesForImport = {
  MAX_CM_DIMENSION,
  MAX_ORDER_LINES,
  dimensionValueSchema,
  fieldName,
  hasCompleteProductIdentity,
  lineSchema,
  plannedOrderSchema,
  productIdentityParts,
  productNotices,
  uniqueMessages,
  unitLabel,
};
