import { customerSiteInputSchema } from './domain.js';
import { shippingProgresses } from './fulfillment.js';
import { orderViews } from './order-views.js';
import { orderInRange, orderStatusMatches } from './order-filter.js';

export const salesForAssistant = {
  customerSiteInputSchema,
  orderInRange,
  orderStatusMatches,
  orderViews,
  shippingProgresses,
};
