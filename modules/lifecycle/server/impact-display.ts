import { AppError, type DeletionGraph, type DeletionRow } from '../../core/server/index.js';
import type { DeletionImpactRow } from '../shared/deletion-headline.js';

type ImpactContext = Pick<DeletionGraph, 'byId' | 'gone'> & {
  deleted(table: string): readonly DeletionRow[];
};
type Display = Pick<DeletionImpactRow, 'direction' | 'partOf' | 'keptBatch' | 'removedMovements'>;
type Project = (row: DeletionRow, action: 'delete' | 'detach', context: ImpactContext) => Display;
const registered = new Map<string, Project>();

/** 表主人提供影响清单上的额外标记，删除计算和范围摘要不读这些标记。 */
export function registerImpactDisplay(rules: Readonly<Record<string, Project>>) {
  for (const table of Object.keys(rules))
    if (registered.has(table)) throw new AppError(table + ' 的删除影响清单规则已经登记。', 500);
  for (const [table, display] of Object.entries(rules)) registered.set(table, display);
}

export function impactDisplay(table: string, row: DeletionRow, action: 'delete' | 'detach', context: ImpactContext) {
  return registered.get(table)?.(row, action, context);
}
