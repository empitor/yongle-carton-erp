/**
 * 插座 operationsForDocuments：采购库存交给单据导出服务端的：采购单导出成订货单时读采购单、订货单和供应商，
 * 合单预览、看号占号，交付完成时标已订货、建或沿用订货单；订货单号。还有单据导出启动时登记一次的订货单来源导出钩子
 * （只许 modules/documents/server/deletion.ts 直接调，别处调由窄引用守卫拦，见 tests/checks/module-narrow-refs.test.ts）。
 * 共用层给单据导出的是 operationsSharedForDocuments（modules/operations/shared/）。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/operations/tests/sockets/。
 */
import type { z } from 'zod';
import type { Actor, Store } from '../../../core/server/index.js';
import type {
  BatchSourceLine, OrderBatchDraft, OrderBatchView, PurchaseView, ScheduleEntry, SupplierView,
} from '../../shared/index.js';
import type { OrderBatchBaseView } from '../../shared/operations-views.js';
import type { PurchaseLinesSource, scheduleEntrySchema } from '../../shared/order-batch.js';
import type { Ids } from './ids.js';

/** 按编号读：一个编号或几个；不给是全部 */

/** 单据导出登记的订货单来源导出：交付完成时把订货单挂到导出记录上，订货单删掉时一起删关联 */
export type BatchExportHooks = {
  link(store: Store, batchId: number, exportId: string): void;
  remove(store: Store, batchId: number): void;
};

export type OperationsForDocuments = {
  /** 采购单、订货单、供应商的读法（和采购页同一份） */
  stock: (store: Store) => {
    /** 供应商；include 是含归档的 */
    suppliers: (include?: boolean, ids?: Ids) => SupplierView[];
    views: {
      /** 订货单详情：采购单、合并后的行、按它登记的到货单、进度；没有报 404 */
      batch: (id: number) => OrderBatchView;
      /** 采购单完整视图（带到货）；include 是含归档的 */
      purchases: (include?: boolean, ids?: Ids) => PurchaseView[];
    };
  };
  /** 订货单 */
  batches: (store: Store) => {
    /** 采购单所在的订货单编号；不在订货单里是 null */
    batchIdOf: (purchaseId: number) => number | null;
    /** 订货单里的采购单编号 */
    memberIds: (batchId: number) => number[];
    /** 几张采购单合成一份订货单：必须是同一家供应商，不是就报错 */
    requireOneSupplier: (purchases: { supplierId: number }[]) => void;
    /** 下一个订货单号（只看不占，预览、排版用）；date 给了按那天编 */
    nextNumber: (date?: string) => string;
    /** 把预览时看到的订货单号真正占住；排版期间被别的占走就报错 */
    reserveNumber: (number: string) => void;
    /** 还没导出时合并后的样子（导出窗口、助手按行号写到货安排用） */
    draft: (purchaseIds: number[], who: Actor | null | undefined) => OrderBatchDraft;
    /** 交付完成：这几张采购单标成已订货，建订货单或沿用原来那份；members 带看到时的版本 */
    completeExport: (
      input: { members: readonly { id: number; version: number }[]; number?: string; exportId: string; schedule?: ScheduleEntry[] },
      who: Actor | null | undefined,
    ) => OrderBatchBaseView;
  };
  /** 采购单的明细带上采购单号、下单日期，数量换成数字（订货单的行从这里取；哪些采购单算进去由调用方先挑好） */
  purchaseLinesOf: (purchases: readonly PurchaseLinesSource[]) => BatchSourceLine[];
  /** 还没写到货安排时按采购单上的预计到货日期排：一行里各采购单的日期都一样才写上 */
  defaultSchedule: (lines: BatchSourceLine[], expectedDate: (purchaseId: number) => string | null | undefined) => ScheduleEntry[];
  /** 导出窗口传来的到货安排换成千分整数 */
  toScheduleEntries: (schedule: z.infer<typeof scheduleEntrySchema>[]) => ScheduleEntry[];
  /** 订货单号：订货单编号 → 单号（含归档的）；编号给空列表回空的 */
  batchNumbers: (store: Store, ids: readonly number[]) => Map<number, string>;
  /** 单据导出启动时登记一次订货单来源导出；登记第二次报 500，不覆盖 */
  registerBatchExports: (hooks: BatchExportHooks) => void;
};
