/**
 * 插座 lifecycleForSales：删除归档交给客户产品订单服务端的（本机管理员改订单前拍整库快照，拿到的凭证经单据流转的连带交回删除引擎）。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/lifecycle/tests/sockets/。
 */
import type { Store } from '../../../core/server/index.js';
import type { TakenSnapshot } from './taken-snapshot.js';

export type LifecycleForSales = {
  /** 先拍一份破坏前快照（reason 写进快照名），拍不成就报错；拍成了交回凭证 */
  takeSnapshot: (store: Store, reason: string) => TakenSnapshot;
};
