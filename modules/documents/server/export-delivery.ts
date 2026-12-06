import type { Store } from '../../core/server/index.js';
import type { Actor } from '../../core/server/index.js';
import { flowForDocuments } from '../../flow/server/index.js';
import { operationsServerForDocuments } from '../../operations/server/index.js';
import { today } from '../../core/shared/index.js';
import type { DocumentExport } from '../shared/index.js';
// 导出文件交付完成后改业务状态：送货单出库（变送货中），订货单的采购单标已订货、建订货批次。在交付完成的事务里调用（service.ts 的 complete）。
// 另有助手导出时要的两样：出卡片前试一遍出库、合并订货单的行。

/**
 * 导出出库：走单据流转的 shipDelivery（插座 flowForDocuments）。生成文件和交付完成跨了北京时间零点时，纸上印的“实际送货日期”是前一天，
 * 出库日要跟纸上一致，带上那天（确认会核对：不能晚于今天、不能早于关联订单的下单日期）。
 */
export function shipExported(store: Store, v: DocumentExport, actor: Actor) {
  const shipDate = v.shipDate && v.shipDate !== today() ? v.shipDate : undefined;
  return flowForDocuments.documents(store).shipDelivery(v.id, v.expectedVersion, actor, shipDate);
}
/** 订货单交付完成：这几张采购单标成已订货（已订货的不动），建订货批次（同一批重新导出时沿用原来的批次） */
export function orderExported(store: Store, v: DocumentExport, exportId: string, actor: Actor) {
  operationsServerForDocuments.batches(store).completeExport(
    {
      members: v.members ?? [{ id: v.id, version: v.expectedVersion }],
      ...(v.batchNumber ? { number: v.batchNumber } : {}),
      exportId,
      schedule: v.scheduleEntries,
    },
    actor,
  );
}
/**
 * 送货单真的出库（和交付完成后同一个出库，不带出库日）：会改库存、写流水。助手的 documents.export 出卡片时
 * 只在 recordCard 的回滚点里调它看出库后的样子，别处直接调就是真出库。
 */
export function shipDeliveryNow(store: Store, id: number, expectedVersion: number, actor: Actor) {
  return flowForDocuments.documents(store).shipDelivery(id, expectedVersion, actor);
}
/** 几张采购单合成一份订货单后的行（助手的 documents.export 按行号写到货安排，按它换成行键） */
export function mergedOrderRows(store: Store, purchaseIds: number[], actor: Actor) {
  return operationsServerForDocuments.batches(store).draft(purchaseIds, actor).rows;
}
