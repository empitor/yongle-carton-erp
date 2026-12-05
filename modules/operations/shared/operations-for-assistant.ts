import { inventoryMetrics, purchaseMetrics } from './business-metrics.js';
import { MAX_RECEIVE_ROWS } from './limits.js';
import { movementDirections, movementSchema } from './operations.js';
import { statusActionFor } from './record-status.js';

export const operationsForAssistant = {
  inventoryMetrics,
  MAX_RECEIVE_ROWS,
  movementDirections,
  movementSchema,
  purchaseMetrics,
  statusActionFor,
};
