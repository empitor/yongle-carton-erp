/**
 * 插座 overviewForApp：业务总览交给装配的（服务端；页面那边的叫 overviewWebForApp，在 web/sockets/）。今日、概况、关联记录和修改历史的地址。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/overview/tests/sockets/。
 */
import type { ProblemLog, RequestAuth, Store, route } from '../../../core/server/index.js';

/** 挂地址的路由（基础的 route 往里写的那种） */
type Router = Parameters<typeof route>[0];

export type OverviewForApp = {
  /** 业务总览的地址，挂在 /api 下；补扫跳过的单据记进出错记录 */
  router: (store: Store, auth: RequestAuth | undefined, problems: Pick<ProblemLog, 'record'>) => Router;
};
