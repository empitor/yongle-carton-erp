// 只管：单据流转交给助手的工具（插座 flowForAssistant 的 tools）的写法和服务：读、写工具绑好上下文，
// 单据流转的服务按业务库现建（无状态，和页面路由同一个）。
import { toolKit } from '../../../core/server/index.js';
import { FlowService } from '../rules/service.js';
import type { FlowToolContext } from '../sockets/flow-for-assistant.js';

export type ToolContext = FlowToolContext;
export const { readTool, planTool } = toolKit.makers<ToolContext>();
/** 这个业务库上的单据流转服务 */
export const flowOf = (ctx: ToolContext) => new FlowService(ctx.store);
