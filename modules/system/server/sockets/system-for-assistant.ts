/**
 * 插座 systemForAssistant：系统资料交给助手的只读工具（使用说明、读程序代码、最近出错、运行日志）。助手拿 tools 拼工具目录。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/system/tests/sockets/。
 */
import type { ProblemLog, toolKit } from '../../../core/server/index.js';

/** 运行日志的一行：时间、来源（输出或错误）、已打码的文字 */
export type RunLogLine = { time: string; stream: '输出' | '错误'; text: string };
/** 读程序代码的范围：root 程序目录；denied 真实数据、备份、配置这类绝对路径，就算落在代码目录里也不给读 */
export type SourceScope = { root: string; denied: string[] };
/** 系统资料的工具要用工具的一方给的服务：出错记录、运行日志（只读它的行）、读代码的范围 */
export type SystemToolContext = toolKit.ToolContext<{
  problems: ProblemLog;
  runLog: { lines: () => RunLogLine[] };
  source: SourceScope;
}>;

export type SystemForAssistant = {
  /** 5 条只读工具：guide.read、source.search、source.read、diagnostics.errors、logs.read（读代码、读日志只给超级管理员） */
  tools: readonly toolKit.ToolDefinition<SystemToolContext>[];
};
