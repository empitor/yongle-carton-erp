/**
 * 插座 lifecycleForAdmin：删除归档交给数据管理服务端的（数据管理里给助手的删除命令、删除预览用）：
 * 和页面删除窗同一个删除引擎。实现（server/index.ts）标注这个类型；验收测试在 modules/lifecycle/tests/sockets/。
 */
import type { Actor, Store } from '../../../core/server/index.js';
import type { DeletionImpactRow } from '../../shared/index.js';

export type LifecycleForAdmin = {
  /**
   * 删除引擎：preview 按选择（哪种记录、哪几条和版本、库存怎么处理）算会一起处理的记录，给范围摘要、影响清单和库存怎么变的说法
   * （另有给页面的几项，原样带着）；deletionAccess 按删除引擎的规则核对谁能删（不能删就报错）；
   * delete 先拍破坏前快照再按预览时的范围删，同一请求编号只删一次
   */
  deletions: (store: Store) => {
    preview: (selection: unknown, who: Actor | null | undefined) => { digest: string; impact: DeletionImpactRow[]; inventoryEffect: string };
    deletionAccess: (who: Actor | null | undefined, selection: unknown) => unknown;
    delete: (raw: unknown, who: Actor | null | undefined, binding: string) => unknown;
  };
};
