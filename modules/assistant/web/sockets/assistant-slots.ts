/**
 * 前端-助手的页面里留给别家的位置（插槽）要的形状：本模块在 web/slots.ts 按这里的形状取，
 * 装配（src/slots.ts）按提供方的插座值填，对不上编译不过。
 */
export type AssistantSlots = {
  /** 订单任务卡预览里明细单价给人看的写法（识别导入给，和 AI 导入页同一个写法）：没有单价写“待定” */
  linePrice(line: { unitPriceExact?: string | null; unitPriceCents?: number | null }): string;
};
