/**
 * 前端-业务总览的页面里留给别家的位置（插槽）要的形状：本模块在 web/slots.ts 用基础的 componentSlot 按这里的形状取，
 * 装配（src/slots.ts）按提供方的插座值填，对不上编译不过。
 */
import type { UiComponent } from '../../../core/web/index';
import type { salesWebForOverview } from '../../../sales/web/index';

/** 窗口办完：关窗、给人看一句 */
type DialogEnds = { close(): void; done(message: string): void };

export type OverviewSlots = {
  /** 今日页订单“下一步”的办理窗口（装配给）：和订单详情同一套，开哪个由客户产品订单定 */
  RecordDialog: UiComponent<
    { dialog: NonNullable<ReturnType<(typeof salesWebForOverview)['orderStepDialog']>> } & DialogEnds
  >;
  /** 送货单导出窗（单据导出给）：状态决定导出是不是出库 */
  DocumentExport: UiComponent<
    { kind: 'delivery'; doc: { id: number; number: string; version: number; status?: string } } & DialogEnds
  >;
  /** 订单详情里的财务段（财务给）：能不能看由财务段自己判断 */
  FinanceRelated: UiComponent<{ kind: 'orders'; id: number }>;
};
