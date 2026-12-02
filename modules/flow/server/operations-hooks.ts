import { operationsRegistry } from '../../operations/server/index.js';
import { registerArrival } from './arrival/register-arrival.js';
import { productionFacts } from './documents/stock-batch-facts.js';
import { alignStock, detachPurchaseLines } from './rules/maintenance-cascade.js';
import {
  batchArrivals, batchHasArrivals, documentNumbers, purchaseArrivals, purchaseReferenced, referencedStock, reservedUnits,
} from './rules/operations-facts.js';

operationsRegistry.registerFlow({
  purchaseArrivals,
  reservedUnits,
  purchaseReferenced,
  referencedStock,
  batchArrivals,
  batchHasArrivals,
  documentNumbers,
  productionFacts,
  detachPurchaseLines,
  alignStock,
  registerArrival,
});
