import type { Actor } from '../../../core/server/index.js';
import { AppError, inSavepoint, requirePermission } from '../../../core/server/index.js';
import type { PurchaseView, ScheduleEntry } from '../../shared/index.js';
import type { OrderBatchBaseView } from '../../shared/operations-views.js';
import type { OrderBatchService } from './batches.js';

type ExportMember = { id: number; version: number };
export type BatchExport = { members: readonly ExportMember[]; number?: string; exportId: string; schedule?: ScheduleEntry[] };
type PurchaseAccess = {
  read(ids: readonly number[]): PurchaseView[];
  order(record: PurchaseView, actor: Actor): void;
};

/** 文件交付后核对采购单，并在同一个保存点标订货、建批次或沿用已有批次。 */
export function completeExport(
  batches: OrderBatchService, { members, ...options }: BatchExport, who: Actor | null | undefined, purchase: PurchaseAccess,
): OrderBatchBaseView {
  const actor = requirePermission(who, 'business:edit');
  const ids = members.map((m) => m.id);
  if (!ids.length || new Set(ids).size !== ids.length) throw new AppError('订货单的采购明细缺失或重复。', 409);
  return inSavepoint(batches.store.db, () => {
    const purchases = new Map(purchase.read(ids).map((p) => [p.id, p]));
    for (const m of members) {
      const record = purchases.get(m.id);
      if (!record || record.archived || record.businessStatus === '已取消')
        throw new AppError('采购已取消或归档，已交付文件但未修改业务状态。', 409);
      // 已订货的可以重发同一批次；是否仍归原批次，由 create 在本保存点内核对。
      if (record.businessStatus === '已订货') continue;
      if (record.version !== m.version)
        throw new AppError(
          '采购单已变化（' + record.number +
            '），文件已交付，但采购单还是待订货，请读取最新采购单后重新导出。',
          409,
        );
      purchase.order(record, actor);
    }
    return batches.create(ids, actor, options);
  });
}
