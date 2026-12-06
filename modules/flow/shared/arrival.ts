import { quantityText } from '../../core/shared/index.js';

export const inspectionFields = {
  acceptedQuantity: quantityText.nullable().optional(),
  rejectedQuantity: quantityText.nullable().optional(),
  stockedQuantity: quantityText.nullable().optional(),
};
