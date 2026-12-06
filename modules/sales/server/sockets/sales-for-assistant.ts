/**
 * 插座 salesForAssistant：客户产品订单交给助手的。助手拿 tools 拼工具目录，不要别的服务。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/sales/tests/sockets/。
 */
import type { toolKit } from '../../../core/server/index.js';

export type SalesForAssistant = {
  /**
   * 唛头的三条工具：marks.list 只读；marks.add、marks.remove 是流程类，出确认卡片，人点确认后按卡片存的参数执行
   * （会话附件经这一轮会话的 open 读）
   */
  tools: readonly toolKit.ToolDefinition<toolKit.ToolContext>[];
};
