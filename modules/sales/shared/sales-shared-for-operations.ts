import { matchesOperationalRecord, pastDate } from './business-metrics.js';
import { specification } from './specification.js';
import { roundingPolicyLabels } from './domain.js';
import { cmLimitIssue, dimensionUnitNames, dimensionUnitSchema, withinCmLimit } from './product-details.js';

export const salesSharedForOperations = {
  cmLimitIssue, dimensionUnitNames, dimensionUnitSchema, matchesOperationalRecord, pastDate,
  roundingPolicyLabels, specification, withinCmLimit,
};
