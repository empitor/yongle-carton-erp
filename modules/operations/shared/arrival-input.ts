import { NOTE_MAX_LENGTH, UNIT_MAX_LENGTH } from './limits.js';
import { arrivalItemSchema, arrivalPriceBasisSchema, noteText, priceInputSchema } from './operations.js';
import { arrivalTimeSchema } from './schedule.js';

export const arrivalInput = {
  arrivalItemSchema, arrivalPriceBasisSchema, arrivalTimeSchema, noteText, NOTE_MAX_LENGTH, UNIT_MAX_LENGTH, priceInputSchema,
};
