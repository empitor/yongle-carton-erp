/**
 * 前端-单据流转的页面里留给别家的位置（插槽）要的形状：本模块在 web/slots.ts 用基础的 componentSlot 按这里的形状取，
 * 装配（src/slots.ts）按提供方的插座值填，对不上编译不过。
 */
import type { UiComponent } from '../../../core/web/index';
import type { FlowKind } from '../../shared/index.js';
import type { planProductionForOrders } from '../../shared/production-plan.js';

/** 窗口办完：关窗、给人看一句 */
type DialogEnds = { close(): void; done(message: string): void };

export type FlowSlots = {
  /** 送货单导出窗（单据导出给）：状态决定导出是不是出库 */
  DocumentExport: UiComponent<
    { kind: 'delivery'; doc: { id: number; number: string; version: number; status?: string } } & DialogEnds
  >;
  /** 永久删除单据（删除归档给）：先查会一起处理的记录，确认后删 */
  DeleteRecords: UiComponent<
    { module: FlowKind; rows: { id: number; version: number; status?: string; number?: string }[] } & DialogEnds
  >;
  /** 一张单据的关联记录和修改历史（业务总览给） */
  RecordContext: UiComponent<{ module: FlowKind; id: number; label?: string; close(): void }>;
  /** 到货、送货单详情里的财务段（财务给，装配按权限决定给不给） */
  FinanceRelated: UiComponent<{ kind: 'arrival' | 'delivery'; id: number }>;
  /** 订单的关联单据（业务总览给）：安排生产按它算哪些已经在做 */
  related: {
    read(entity: 'orders', id: number): Promise<NonNullable<Parameters<typeof planProductionForOrders>[1][number]>>;
  };
};
