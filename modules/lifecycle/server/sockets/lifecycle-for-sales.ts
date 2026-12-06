/**
 * 插座 lifecycleForSales：删除归档交给客户产品订单服务端的（本机管理员改订单前拍整库快照，拿到的凭证经单据流转的连带交回删除引擎）。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/lifecycle/tests/sockets/。
 */
import type { Store } from '../../../core/server/index.js';

/**
 * 拍过破坏前快照的凭证：只有 takeSnapshot 交得出（删除引擎只认它自己交出去的），covers 是拍的是不是这个业务库。
 * 删除引擎的“不另拍快照的删除”要它（lifecycleForFlow）
 */
export type TakenSnapshot = { covers: (store: Store) => boolean };

export type LifecycleForSales = {
  /** 先拍一份破坏前快照（reason 写进快照名），拍不成就报错；拍成了交回凭证 */
  takeSnapshot: (store: Store, reason: string) => TakenSnapshot;
};
