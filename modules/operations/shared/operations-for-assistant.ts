import { inventoryMetrics, purchaseMetrics } from './business-metrics.js';
import { MAX_RECEIVE_ROWS, NOTE_MAX_LENGTH } from './limits.js';
import { arrivalProgresses, movementSchema } from './operations.js';
import { statusActionFor } from './record-status.js';
import { arrivalTimeSchema } from './schedule.js';
import { stockKinds } from './stock-kinds.js';

export const operationsForAssistant = {
  arrivalProgresses,
  arrivalTimeSchema,
  inventoryMetrics,
  MAX_RECEIVE_ROWS,
  movementSchema,
  NOTE_MAX_LENGTH,
  purchaseMetrics,
  statusActionFor,
  stockKinds,
};
