import type { DraftField, LineField } from '../shared/index.js';
import { normalizeDimensionUnit, salesDimensions } from '../../sales/shared/index.js';
export function productFieldsFromDraft(f: Record<LineField, DraftField>) {
  const raw = f.dimensionUnit.value?.trim() || '',
    dimensionUnit = normalizeDimensionUnit(raw);
  return {
    name: f.productName.value || '',
    length: salesDimensions.parseDimension(f.length.value),
    width: salesDimensions.parseDimension(f.width.value),
    height: salesDimensions.parseDimension(f.height.value),
    dimensionUnit,
    dimensionUnitRaw: dimensionUnit ? '' : raw,
    material: f.material.value || '',
    flute: f.flute.value || '',
    requirements: f.requirements.value || '',
    customerProductCode: f.productCode.value || '',
  };
}
