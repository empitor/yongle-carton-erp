import { z } from 'zod';
import { deletionBusiness } from './deletion-business.js';
import { DELETION_MAX_RECORDS, impactRowSchema, inventoryPolicies } from './deletion-request.js';

export const lifecycleForAssistant = {
  DELETION_MAX_RECORDS,
  impactRowSchema,
  inventoryPolicies,
  deletionSelection: z.lazy(() => deletionBusiness().deletionSelection),
  get deletionHeadline() { return deletionBusiness().deletionHeadline; },
  get deletionModuleTable() { return deletionBusiness().deletionModuleTable; },
  get inventoryOptions() { return deletionBusiness().inventoryOptions; },
};
