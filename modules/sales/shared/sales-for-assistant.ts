import { customerSiteInputSchema } from './domain.js';
import { shippingProgresses } from './fulfillment.js';
import { SEARCH_MAX_LENGTH } from './limits.js';
import { orderViews } from './order-views.js';
import { sameProductInBatch } from './product-details.js';
import { orderInRange, orderStatusMatches } from './order-filter.js';

export const salesForAssistant = {
  SEARCH_MAX_LENGTH,
  customerSiteInputSchema,
  orderInRange,
  orderStatusMatches,
  orderViews,
  sameProductInBatch,
  shippingProgresses,
};
