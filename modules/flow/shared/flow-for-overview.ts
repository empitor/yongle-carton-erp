import { activeDoc } from './physical-flow.js';
import { flowFieldReferences } from './field-references.js';
import { specificationMismatch, specificationMismatchText } from './warehouse-delivery.js';

export const flowForOverview = { activeDoc, specificationMismatch, specificationMismatchText, references: flowFieldReferences };
