/**
 * 插座 operationsForApp：采购库存交给装配（server/app.ts）的：挂在 /api 下的采购库存接口。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/operations/tests/sockets/。
 */
import type { RequestAuth, Store, pageProblemRouter } from '../../../core/server/index.js';

/** express 的 Router（插座文件不引包，从基础出口里同样回 Router 的函数取类型） */
type Router = ReturnType<typeof pageProblemRouter>;

export type OperationsForApp = {
  /**
   * 供应商、采购单、库存品和流水、订货单（含登记到货）的接口（接口表 modules/operations/shared/operations-api.ts）。
   * auth 不给是没有账号体系：认不出人，要登录的接口都拒绝
   */
  router: (store: Store, auth?: RequestAuth) => Router;
};
