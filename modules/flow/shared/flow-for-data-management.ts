import { deliverySites } from './delivery-plan.js';
import { flowFieldReferences } from './field-references.js';
import { flowStates, pendingLabels, storedFlowStatusName } from './physical-flow.js';

export const flowForDataManagement = {
  deliverySites,
  flowStates,
  pendingLabels,
  storedFlowStatusName,
  references: flowFieldReferences,
};
