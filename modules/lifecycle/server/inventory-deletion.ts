import { AppError, type DeletionGraph, type DeletionRow } from '../../core/server/index.js';
import type { InventoryEffectInput } from './deletion-summary.js';

type PlannedRow = { table: string; row: DeletionRow };
type Figures = Omit<InventoryEffectInput, 'module' | 'count' | 'policy' | 'choiceDocs' | 'keptDocs'>;

type InventoryDeletion = {
  digest(read: DeletionGraph['rows']): unknown[][];
  figures(input: {
    table: string;
    selected: readonly number[];
    deletions: readonly PlannedRow[];
    updates: readonly (PlannedRow & { value: Record<string, unknown> })[];
    graph: Pick<DeletionGraph, 'ids' | 'byId' | 'rows' | 'policy'>;
  }): Figures & { choiceSources: { kind: string; id: number }[] };
};

let registered: InventoryDeletion | undefined;

/** 库存模块提供删除确认用的流水摘要和预览显示的数量。 */
export function registerInventoryDeletion(rules: InventoryDeletion) {
  if (registered) throw new AppError('库存删除预览规则已登记。', 500);
  registered = rules;
}

export function inventoryDeletion() {
  if (!registered) throw new AppError('库存删除预览规则尚未登记。', 500);
  return registered;
}
