import type { DatePreset } from '../../core/shared/index';
import { presetRange } from '../../core/web/index';
import { movementTypes } from '../shared/movement-filters.js';

// 流水页的筛选：地址上的时间范围、流水类型下拉（类型的顺序和说明在 modules/operations/shared/movement-filters.ts）。

/** 流水页地址上 range 能给的取值；不给或不认识时看最近两个月 */
const movementRangePresets: readonly DatePreset[] = ['1', '2', '3', 'all', 'custom'];
const DEFAULT_MOVEMENT_RANGE: DatePreset = '2';
function initialMovementRange(route: { range?: DatePreset; start?: string; end?: string }, date?: string) {
  const preset = movementRangePresets.find((p) => p === route.range) ?? DEFAULT_MOVEMENT_RANGE;
  const range = presetRange(preset, date);
  return {
    preset,
    start: preset === 'custom' ? route.start || '' : range.start,
    end: preset === 'custom' ? route.end || '' : range.end,
  };
}

export const movementListFilters = { initialMovementRange, movementTypes };
