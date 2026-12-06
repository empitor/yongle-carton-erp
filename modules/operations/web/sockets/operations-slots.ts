/**
 * 前端-采购库存的页面里留给别家的位置（插槽）要的形状：本模块在 web/slots.ts 用基础的 componentSlot 按这里的形状取，
 * 装配（src/slots.ts）按提供方的插座值填，对不上编译不过。还有采购单的“下一步”（本模块算，交给关联段显示）。
 */
import type { Slots, UiComponent, UiNode } from '../../../core/web/index';
import type { PurchaseView, RecordEntity } from '../../shared/index.js';

/** 窗口办完：关窗、给人看一句 */
type DialogEnds = { close(): void; done(message: string): void };
/** 关联单据的读法（业务总览给）：读到的只转交给关联段，形状照装配接的那份 */
type RelatedReads = NonNullable<Slots['related']>;

/** 采购单的一步：下单给供应商（导出订货单）、登记到货 */
export type PurchaseStep = {
  key: string;
  kind: 'arrival' | 'export';
  title: string;
  detail: string;
  label: string;
  params?: Record<string, string>;
};
/** 采购单的“下一步”：done 是办完了的一句；采购单没有提示和明细进度（notes、lines 是空的） */
export type PurchasePlan = { done?: string; steps: PurchaseStep[]; notes: []; lines: [] };

/** 采购单、库存品详情头部能开的办理窗口：导出订货单、登记到货、按库存品安排送货（装配的 RecordDialog 照这几种画） */
export type OperationsRecordDialog =
  | { type: 'order-sheet'; purchaseIds: number[] }
  | { type: 'receive'; purchaseId: number }
  | { type: 'delivery'; stockIds: number[] };

export type OperationsSlots = {
  /** 仓储页的到货、送货（单据流转给） */
  WarehouseDocuments: UiComponent<{ kind: 'arrival' | 'delivery' }>;
  /** 安排送货（单据流转给）：按库存品或地址里带来的订单 */
  DeliveryPlan: UiComponent<{ orderIds?: number[]; stockIds?: number[] } & DialogEnds>;
  /** 登记到货（单据流转给）：按订货单或采购单 */
  BatchReceive: UiComponent<{ purchaseId?: number; batchId?: number } & DialogEnds>;
  /** 更正一张到货单（单据流转给）：采购单详情的到货记录里点“更正” */
  ArrivalCorrection: UiComponent<{ id: number } & DialogEnds>;
  /** 成品批次的完工单备注（单据流转给） */
  CompletionInfoDialog: UiComponent<
    { id: number; version: number; handler: string; notes: string; number?: string; date?: string } & DialogEnds
  >;
  /** 采购单的到货记录（单据流转给）：只看某一行时给 lineId，能更正时给 onCorrect */
  ReceiptHistory: UiComponent<{
    receipts: readonly PurchaseView['receipts'][number][];
    lineId?: number;
    onCorrect?: (id: number) => void;
  }>;
  /** 导出订货单（单据导出给） */
  DocumentExport: UiComponent<{ kind: 'purchase'; purchaseIds: number[] } & DialogEnds>;
  /** 采购单详情的骨架（业务总览给）：最上面一句“下一步”，中间是采购单本身，最后是关联单据 */
  RelatedBusiness: UiComponent<{
    entity: 'purchases';
    row: { id: number; archived?: boolean };
    related: {
      data: Awaited<ReturnType<RelatedReads['read']>> | null;
      plan: PurchasePlan | null;
      error: string;
      canEdit: boolean;
    };
    children?: UiNode;
  }>;
  /** 一条记录的关联记录和修改历史（业务总览给） */
  RecordContext: UiComponent<{ module: RecordEntity; id: number; label?: string; close(): void }>;
  /** 永久删除（删除归档给）：先查会一起处理的记录，确认后删 */
  DeleteRecords: UiComponent<
    { module: RecordEntity; rows: { id: number; version: number; number?: string; name?: string }[] } & DialogEnds
  >;
  /** 详情头部的办理窗口（装配给） */
  RecordDialog: UiComponent<{ dialog: OperationsRecordDialog } & DialogEnds>;
  /** 关联单据的读法（业务总览给）：采购单详情读关联单据，安排订料读订单上次订的纸板 */
  related: RelatedReads;
  /** 成品库存品的批次读法（单据流转给）：批次的形状照装配接的那份 */
  stockBatchFacts: NonNullable<Slots['stockBatchFacts']>;
};
