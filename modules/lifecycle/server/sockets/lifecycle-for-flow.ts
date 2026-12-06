/**
 * 插座 lifecycleForFlow：删除归档交给单据流转服务端的（本机管理员改订单时连带整张删掉送货单）：和页面删除窗同一个删除引擎，
 * 只是用客户产品订单改订单前拍好的快照，不再拍第二份。实现（server/index.ts）标注这个类型；验收测试在 modules/lifecycle/tests/sockets/。
 */
import type { Actor, Store } from '../../../core/server/index.js';
import type { TakenSnapshot } from './lifecycle-for-sales.js';

export type LifecycleForFlow = {
  /**
   * 删除引擎：preview 按选择（哪种记录、哪几条和版本、库存怎么处理）核对谁能删、算范围摘要 digest（另有给页面的几项，原样带着）；
   * deleteAfterSnapshot 核对和删除跟页面删除一样，只是不再拍快照：snapshot 不是删除归档交出的、不是这个业务库拍的就报错不删，
   * 同一请求编号只删一次
   */
  deletions: (store: Store) => {
    preview: (selection: unknown, who: Actor | null | undefined) => { digest: string };
    deleteAfterSnapshot: (raw: unknown, who: Actor | null | undefined, binding: string, snapshot: TakenSnapshot) => unknown;
  };
};
