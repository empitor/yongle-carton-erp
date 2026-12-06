import { AppError, type DeletionRow } from '../../core/server/index.js';
import type { ImpactContext, ImpactProjection } from './sockets/lifecycle-registry.js';

const registered = new Map<string, ImpactProjection>();

/** 表主人提供影响清单上的额外标记，删除计算和范围摘要不读这些标记。 */
export function registerImpactDisplay(rules: Readonly<Record<string, ImpactProjection>>) {
  for (const table of Object.keys(rules))
    if (registered.has(table)) throw new AppError(table + ' 的删除影响清单规则已经登记。', 500);
  for (const [table, display] of Object.entries(rules)) registered.set(table, display);
}

export function impactDisplay(table: string, row: DeletionRow, action: 'delete' | 'detach', context: ImpactContext) {
  return registered.get(table)?.(row, action, context);
}
