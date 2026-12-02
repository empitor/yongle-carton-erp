import type { Store } from '../../core/server/index.js';
import type { Actor } from '../../core/server/index.js';
import { FlowService } from '../../flow/server/index.js';
import { OrderBatchService } from '../../operations/server/index.js';
import { today } from '../../core/shared/index.js';
import type { DocumentExport } from '../shared/index.js';
// 导出文件交付完成后改业务状态：送货单出库（变送货中），订货单的采购单标已订货、建订货批次。在交付完成的事务里调用（service.ts 的 complete）。

/**
 * 导出出库：走 FlowService.shipDelivery。生成文件和交付完成跨了北京时间零点时，纸上印的“实际送货日期”是前一天，
 * 出库日要跟纸上一致，带上那天（确认会核对：不能晚于今天、不能早于关联订单的下单日期）。
 */
export function shipExported(store: Store, v: DocumentExport, actor: Actor) {
  const shipDate = v.shipDate && v.shipDate !== today() ? v.shipDate : undefined;
  return new FlowService(store).shipDelivery(v.id, v.expectedVersion, actor, shipDate);
}
/** 订货单交付完成：这几张采购单标成已订货（已订货的不动），建订货批次（同一批重新导出时沿用原来的批次） */
export function orderExported(store: Store, v: DocumentExport, exportId: string, actor: Actor) {
  new OrderBatchService(store).completeExport(
    {
      members: v.members ?? [{ id: v.id, version: v.expectedVersion }],
      ...(v.batchNumber ? { number: v.batchNumber } : {}),
      exportId,
      schedule: v.scheduleEntries,
    },
    actor,
  );
}
