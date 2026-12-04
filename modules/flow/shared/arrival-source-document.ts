import { z } from 'zod';
import { priceBases } from '../../core/shared/index.js';

/** 到货原件的识别结果。原件上空着的格子用 null。 */
const cellText = z.string().nullable();
const receiptResult = z.object({
  supplierName: cellText,
  reference: cellText,
  purchaseNumber: cellText,
  date: cellText,
  notes: cellText,
  warnings: z.array(z.string()),
  lines: z.array(
    z.object({
      name: cellText,
      specification: cellText,
      material: cellText,
      flute: cellText,
      length: cellText,
      width: cellText,
      dimensionUnit: cellText,
      quantity: cellText,
      unit: cellText,
      area: cellText,
      unitPrice: cellText,
      priceBasis: z.enum(priceBases).nullable(),
      notes: cellText,
    }),
  ),
});

/** flow_sources.document 存的内容。原件种类由同表的 kind 列负责。 */
export const arrivalSourceDocument = z.object({
  result: receiptResult.nullable(),
  promptUsage: z.object({ id: z.string(), name: z.string(), revision: z.number(), hash: z.string() }).optional(),
  recognizedAt: z.string().optional(),
  lastError: z.object({ at: z.string(), state: z.enum(['cancelled', 'failed']), message: z.string() }).optional(),
});
