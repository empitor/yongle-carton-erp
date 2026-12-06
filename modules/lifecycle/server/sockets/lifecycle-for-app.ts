/**
 * 插座 lifecycleForApp（服务端）：删除归档交给装配（server/app.ts）挂的两组地址。前端的叫 lifecycleWebForApp，在 web/sockets/，两边各管各的。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/lifecycle/tests/sockets/。
 */
import type { RequestAuth, Store, route } from '../../../core/server/index.js';

/** 一组地址（基础 route 往里写的那种），装配挂到 express 上 */
type ApiRouter = Parameters<typeof route>[0];

export type LifecycleForApp = {
  /** 业务界面的删除（装配挂在 /api/deletions 下）：影响清单、按同一范围删除、重试原样返回 */
  deletionRouter: (store: Store, auth: RequestAuth) => ApiRouter;
  /** 六类档案的批量归档、恢复（POST /<档案>/batch，装配挂在 /api 下）；没给 auth 的一律拒绝 */
  lifecycleRouter: (store: Store, auth?: RequestAuth) => ApiRouter;
};
