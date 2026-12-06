/**
 * 插座 assistantForApp：助手交给装配的。建助手（要用的别的模块的东西一次给全）、助手的地址、助手工具设置库的默认位置。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/assistant/tests/sockets/。
 *
 * Own 是助手自己的两样：建好的助手（manager，purgeRemovedAccounts() 给每日清理认出已删账号的数据）和建它要给的依赖（deps）。
 * 插座文件不引本模块的实现，类型写成类型参数，由实现标注时填上。
 */
import type { RequestAuth, route } from '../../../core/server/index.js';

/** 挂地址的路由（基础的 route 往里写的那种） */
type Router = Parameters<typeof route>[0];

export type AssistantForApp<Own extends { manager: unknown; deps: unknown }> = {
  /** 建助手：依赖缺一样编译不过 */
  open: (deps: Own['deps']) => Own['manager'];
  /** 助手的地址，挂在 /api/assistant 下（要登录） */
  router: (manager: Own['manager'], auth: RequestAuth) => Router;
  /** 助手工具设置库的默认位置：业务库目录下 ai-tools/tools.sqlite */
  toolSettingsPath: () => string;
};
