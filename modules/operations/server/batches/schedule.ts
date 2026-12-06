import { quantityUnits } from '../../../core/shared/index.js';
import { batchRows, scheduleEntrySchema, type BatchSourceLine, type ScheduleEntry } from '../../shared/order-batch.js';
import type { PurchaseLinesSource } from '../sockets/base-views.js';
import type { z } from 'zod';

// 订货单服务端的几样算法：从采购单取订货单行、没写到货安排时的默认安排、改到货安排时的换算、今日页“今天要到”。
// 单据导出（经插座 operationsForDocuments）和业务总览（经插座 operationsForOverview）也用这几样。

/**
 * 采购单的明细带上采购单号、下单日期，数量换成数字：订货单的预览、详情、导出、到货登记都从这里取行。
 * 哪些采购单算进去（已订货的、没取消的）由调用方先挑好。
 */
export const purchaseLinesOf = (purchases: readonly PurchaseLinesSource[]): BatchSourceLine[] =>
  purchases.flatMap((p) =>
    p.lines.map((l) => ({
      ...l,
      purchaseId: p.id,
      purchaseNumber: p.number,
      purchaseOrderDate: p.orderDate,
      quantityUnits: Number(l.quantityUnits),
      receivedUnits: Number(l.receivedUnits),
    })),
  );
/** 改到货安排、导出订货单时传来的安排换成千分整数 */
export const toScheduleEntries = (schedule: z.infer<typeof scheduleEntrySchema>[]): ScheduleEntry[] =>
  schedule.map((s) => ({ rowKey: s.rowKey, quantityUnits: quantityUnits(s.quantity), dueDate: s.dueDate }));
/** 还没写到货安排时按采购单上的预计到货日期排：一行里各采购单的日期都一样才写上。 */
export function defaultSchedule(lines: BatchSourceLine[], expectedDate: (purchaseId: number) => string | null | undefined): ScheduleEntry[] {
  return batchRows(lines).flatMap((r) => {
    const dates = new Set(r.lines.map((l) => expectedDate(l.purchaseId) || null));
    const date = dates.size === 1 ? [...dates][0] : null;
    return date ? [{ rowKey: r.key, quantityUnits: r.orderedUnits, dueDate: date }] : [];
  });
}

/**
 * 今日页“今天要到”：截止日是这天、还没到齐的段，加上已过截止日还没到齐的（逾期，排在前面，再按截止日先后）。
 * batches 是还没到齐的订货单（OrderBatchService.open）；逾期按传进来的 date 算。
 */
export function dueSegments(
  batches: {
    id: number;
    number: string;
    supplierName: string;
    rows: { name: string; unit: string; schedule: { dueDate: string | null; remainingUnits: number }[] }[];
  }[],
  date: string,
) {
  return batches
    .flatMap((b) =>
      b.rows.flatMap((r) =>
        r.schedule.flatMap((s) =>
          s.remainingUnits > 0 && s.dueDate && s.dueDate <= date
            ? [
                {
                  batchId: b.id,
                  batchNumber: b.number,
                  supplierName: b.supplierName,
                  name: r.name,
                  unit: r.unit,
                  dueDate: s.dueDate,
                  remainingUnits: s.remainingUnits,
                  overdue: s.dueDate < date,
                },
              ]
            : [],
        ),
      ),
    )
    .sort((a, b) => Number(b.overdue) - Number(a.overdue) || a.dueDate.localeCompare(b.dueDate) || a.batchId - b.batchId);
}
