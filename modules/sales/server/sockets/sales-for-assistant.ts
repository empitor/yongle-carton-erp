/**
 * 插座 salesForAssistant：客户产品订单交给助手的。助手拿 tools 拼工具目录，cards 写确认卡片上的客户、产品、订单，
 * 系统体检用 unassignedProducts。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/sales/tests/sockets/。
 */
import type { Store, toolKit } from '../../../core/server/index.js';

export type SalesForAssistant = {
  /**
   * 唛头的三条工具：marks.list 只读；marks.add、marks.remove 是流程类，出确认卡片，人点确认后按卡片存的参数执行
   * （会话附件经这一轮会话的 open 读）
   */
  tools: readonly toolKit.ToolDefinition<toolKit.ToolContext>[];
  /** 确认卡片上的客户（customers）、产品（products）、订单（orders） */
  cards: readonly toolKit.RecordCardKind[];
  /**
   * 还没定所属客户、没归档的产品（体检用）：总数和前 limit 个（名称、给哪几家客户下过单）；
   * 下过单的客户多的排前面，一样多的新建的排前面
   */
  unassignedProducts: (store: Store, limit: number) => {
    total: number;
    shown: { id: number; name: string; orderedCustomers: string[] }[];
  };
};
