import { salesRegistry } from '../../sales/server/index.js';
import { pendingDeliveryNumbers } from './documents/document-lookups.js';
import { clearHistoricalDeliverySites } from './documents/document-store.js';
import { shippedByLine } from './documents/shipped.js';
import { maintenanceEditGuard, orderEditGuard } from './rules/order-edit-guard.js';
import { finishOrderEdit, prepareOrderEdit, refreshSavedOrder } from './rules/sales-order-cascade.js';
import { followCustomerEdits } from './rules/site-edits.js';

salesRegistry.registerFlow({
  orderEditGuard: (store, before, mode) =>
    mode === 'maintenance' ? maintenanceEditGuard(store.db, before) : orderEditGuard(store.db, before),
  prepareOrderEdit,
  finishOrderEdit,
  refreshSavedOrder,
  pendingDeliveryNumbers,
  clearHistoricalDeliverySites,
  followCustomerEdits,
  shippedByLine: (store, ids) => shippedByLine(store.db, ids),
});
