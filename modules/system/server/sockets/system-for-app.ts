/**
 * 插座 systemForApp：系统资料交给装配的（服务端；页面那边的叫 systemWebForApp，在 web/sockets/）。使用手册的地址、运行日志、读程序代码的范围；
 * 运行日志和读代码的范围装配原样交给助手。实现（server/index.ts）标注这个类型；验收测试在 modules/system/tests/sockets/。
 */
import type { RequestAuth, route } from '../../../core/server/index.js';
import type { RunLogLine, SourceScope } from './system-for-assistant.js';

/** 挂地址的路由（基础的 route 往里写的那种） */
type Router = Parameters<typeof route>[0];

/** 正在记的运行日志：读回各行（给助手的运行日志工具），stop 撤掉对进程输出的抄录 */
export type CapturedRunLog = { lines: () => RunLogLine[]; stop: () => void };

export type SystemForApp = {
  /** 使用手册（docs/使用手册.md）的地址 GET /guide，挂在 /api 下：“使用说明”页读它 */
  manualRouter: (auth: RequestAuth | undefined) => Router;
  runLog: {
    /** 运行日志的默认位置：业务库目录下 logs/run.log */
    defaultPath: () => string;
    /** 从这时起把进程的标准输出、标准错误另抄一份进 file（原来的输出照旧） */
    capture: (file: string) => CapturedRunLog;
  };
  /** 读程序代码的范围：程序目录，真实数据、备份、配置目录列为禁区 */
  programSource: () => SourceScope;
};
