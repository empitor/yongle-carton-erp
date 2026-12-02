import type { DraftField, LineField } from '../shared/index.js';
import { salesFieldsForImport, normalizeDimensionUnit } from '../../sales/shared/index.js';
export function productFieldsFromDraft(f: Record<LineField, DraftField>) {
  const raw = f.dimensionUnit.value?.trim() || '',
    dimensionUnit = normalizeDimensionUnit(raw);
  return {
    name: f.productName.value || '',
    length: salesFieldsForImport.parseDimension(f.length.value),
    width: salesFieldsForImport.parseDimension(f.width.value),
    height: salesFieldsForImport.parseDimension(f.height.value),
    dimensionUnit,
    dimensionUnitRaw: dimensionUnit ? '' : raw,
    material: f.material.value || '',
    flute: f.flute.value || '',
    requirements: f.requirements.value || '',
    customerProductCode: f.productCode.value || '',
  };
}
