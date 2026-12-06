/**
 * 前端-客户产品订单的页面里留给别家的位置（插槽）要的形状：本模块在 web/slots.ts 用基础的 componentSlot 按这里的形状取，
 * 装配（src/slots.ts）按提供方的插座值填，对不上编译不过。还有订单详情头部能开的办理窗口（今日页也用同一套）。
 */
import type { Slots, UiComponent, UiNode } from '../../../core/web/index';
import type { TrackedOrder } from '../../shared/index.js';

/** 窗口办完：关窗、给人看一句 */
type DialogEnds = { close(): void; done(message: string): void };
/** 关联单据和算“下一步”（业务总览给）：读到的只转交给算下一步和关联段，形状照装配接的那份 */
type RelatedReads = NonNullable<Slots['related']>;
/** 订单的“下一步”（业务总览按订单和关联单据算）：头部按钮按 kind、params 开窗 */
export type OrderPlan = ReturnType<Awaited<ReturnType<RelatedReads['loadOrderPlanner']>>>;
/** 订单、客户、产品三类档案 */
type SalesEntity = 'orders' | 'customers' | 'products';

/** 订单、产品详情头部能开的办理窗口：登记完工或打开送货单、安排订料、安排送货、安排生产（装配的 RecordDialog 照这几种画） */
export type SalesRecordDialog =
  | { type: 'flow'; mode: 'production' | 'delivery'; params: Record<string, string> }
  | { type: 'purchase'; orderId: number; productIds: number[] }
  | { type: 'delivery'; orderIds: number[] }
  | { type: 'task'; orderIds?: number[]; products?: { id: number; name: string }[] };

export type SalesSlots = {
  /** 安排生产（单据流转给）：按订单或产品 */
  TaskPlan: UiComponent<{ orderIds?: number[]; products?: { id: number; name: string }[] } & DialogEnds>;
  /** 安排送货（单据流转给）：按订单 */
  DeliveryPlan: UiComponent<{ orderIds: number[] } & DialogEnds>;
  /** 安排订料（采购库存给）：按订单 */
  PurchaseLaunch: UiComponent<{ orderIds: number[] } & DialogEnds>;
  /** 订单详情的骨架（业务总览给）：最上面一句“下一步”，中间是订单本身（hint 是生产上要注意的一句），最后是关联单据 */
  RelatedBusiness: UiComponent<{
    entity: 'orders';
    row: Pick<TrackedOrder, 'id' | 'status' | 'lines'> & { archived?: boolean };
    related: {
      data: Awaited<ReturnType<RelatedReads['read']>> | null;
      plan: OrderPlan | null;
      error: string;
      canEdit: boolean;
    };
    children: (hint: string) => UiNode;
  }>;
  /** 一条记录的关联记录和修改历史（业务总览给） */
  RecordContext: UiComponent<{ module: SalesEntity; id: number; label?: string; close(): void }>;
  /** 永久删除（删除归档给）：先查会一起处理的记录，确认后删 */
  DeleteRecords: UiComponent<
    { module: SalesEntity; rows: { id: number; version: number; number?: string; name?: string }[] } & DialogEnds
  >;
  /** 详情头部的办理窗口（装配给） */
  RecordDialog: UiComponent<{ dialog: SalesRecordDialog } & DialogEnds>;
  /** 关联单据的读法和算订单“下一步”的函数（业务总览给） */
  related: RelatedReads;
};
