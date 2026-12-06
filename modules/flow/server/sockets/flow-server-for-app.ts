/**
 * 插座 flowServerForApp：单据流转服务端交给装配（server/app.ts）的：挂在 /api/flow 下的单据接口
 * （前端交给装配的另有 web/sockets/flow-for-app.ts，所以这里带 Server）。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/flow/tests/sockets/。
 */
import type { RequestAuth, Store, pageProblemRouter } from '../../../core/server/index.js';

/** express 的 Router（插座文件不引包，从基础出口里同样回 Router 的函数取类型） */
type Router = ReturnType<typeof pageProblemRouter>;

export type FlowServerForApp = {
  /**
   * 到货、生产任务、完工、送货单和采购退货、仓库日台账的接口（接口表 modules/flow/shared/flow-api.ts）。
   * auth 不给是没有账号体系：认不出人，要登录的接口都拒绝
   */
  router: (store: Store, auth?: RequestAuth) => Router;
};
