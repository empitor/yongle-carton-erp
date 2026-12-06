/**
 * 插座 salesForApp：客户产品订单交给装配（server/app.ts）的：挂的两组地址，和交给收件箱“从收件新建订单”的新建订单。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/sales/tests/sockets/。
 */
import type { Actor, RequestAuth, Store, route } from '../../../core/server/index.js';
import type { TrackedOrder } from '../../shared/index.js';

/** 一组地址（基础 route 往里写的那种），装配挂到 express 上 */
type ApiRouter = Parameters<typeof route>[0];

export type SalesForApp = {
  /**
   * 客户、产品、订单的列表、单条、新建、修改和订单状态动作（接口表 shared/records-api.ts，装配挂在 /api 下）；
   * 给了 auth 的写接口要业务编辑权限，没给的不查（没启用登录）
   */
  recordsRouter: (store: Store, auth?: RequestAuth) => ApiRouter;
  /** 产品唛头的列表、上传、改、删和取文件（接口表 shared/mark-api.ts，装配挂在 /api 下）；写接口没给 auth 一律拒绝 */
  marksRouter: (store: Store, auth?: RequestAuth) => ApiRouter;
  /**
   * 人工新建订单（和订单页的新建同一个入口）：正文要带请求号 requestId，没带的叫人刷新页面；
   * 同一个账号用同一个请求号重试时回原订单。交回带进度的订单
   */
  createOrder: (store: Store, body: unknown, actor: Actor | null) => TrackedOrder;
};
