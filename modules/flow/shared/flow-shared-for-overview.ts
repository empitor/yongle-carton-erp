import { purchaseReturnStatusNames } from './labels.js';
import { activeDoc } from './physical-flow.js';
import { flowFieldReferences } from './field-references.js';
import { specificationMismatch, specificationMismatchText } from './warehouse-delivery.js';

export const flowSharedForOverview = {
  activeDoc,
  purchaseReturnStatusNames,
  specificationMismatch,
  specificationMismatchText,
  references: flowFieldReferences,
};
