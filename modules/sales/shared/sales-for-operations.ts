import { matchesOperationalRecord } from './business-metrics.js';
import { specification } from './specification.js';
import { roundingPolicyLabels } from './domain.js';
import { dimensionUnitNames } from './product-details.js';

export const salesForOperations = { dimensionUnitNames, matchesOperationalRecord, roundingPolicyLabels, specification };
