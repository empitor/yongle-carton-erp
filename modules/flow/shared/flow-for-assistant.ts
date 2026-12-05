import { deliveryPlan } from './delivery-plan.js';
import {
  arrivalCorrectionPreviewSchema, deliveryCorrectionPreviewSchema, productionCorrectionPreviewSchema,
} from './flow-correction.js';
import { UNDO_REASON_MAX_LENGTH } from './flow-requests.js';
import { purchaseReturnStatusNames } from './labels.js';
import { matchesFlowSaying, matchesFlowStatus } from './physical-flow.js';
import { assistantProductionCompletionSchema } from './production-completion.js';
import { planProductionForOrders } from './production-plan.js';

export const flowForAssistant = {
  arrivalCorrectionPreviewSchema,
  assistantProductionCompletionSchema,
  deliveryCorrectionPreviewSchema,
  deliveryPlan,
  matchesFlowSaying,
  matchesFlowStatus,
  planProductionForOrders,
  productionCorrectionPreviewSchema,
  purchaseReturnStatusNames,
  UNDO_REASON_MAX_LENGTH,
};
