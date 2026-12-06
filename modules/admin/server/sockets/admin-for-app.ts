/**
 * 插座 adminForApp：数据管理交给装配的（服务端；页面那边的叫 adminWebForApp，在 web/sockets/）。数据管理的地址。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/admin/tests/sockets/。
 */
import type { RequestAuth, Store, route } from '../../../core/server/index.js';
import type { AdminImports } from './admin-needs.js';

/** 挂地址的路由（基础的 route 往里写的那种） */
type Router = Parameters<typeof route>[0];

export type AdminForApp = {
  /**
   * 数据管理的地址，挂在 /api/management 下（只给本机管理员）。imports 是装配建的识别导入总入口
   * （识别文件的管理和一键清空用），不给时识别文件的两个地址回 503
   */
  router: (store: Store, auth: RequestAuth, imports?: AdminImports) => Router;
};
