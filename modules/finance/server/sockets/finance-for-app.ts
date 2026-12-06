/**
 * 插座 financeForApp：财务交给装配的（服务端；页面那边的叫 financeWebForApp，在 web/sockets/）。财务的地址。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/finance/tests/sockets/。
 */
import type { ProblemLog, RequestAuth, Store, route } from '../../../core/server/index.js';

/** 挂地址的路由（基础的 route 往里写的那种） */
type Router = Parameters<typeof route>[0];

export type FinanceForApp = {
  /** 财务的地址，挂在 /api/finance 下；补扫跳过的单据记进出错记录 */
  router: (store: Store, auth: RequestAuth | undefined, problems: ProblemLog) => Router;
};
