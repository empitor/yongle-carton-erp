/**
 * 插座 lifecycleForAdmin：删除归档交给数据管理服务端的（数据管理里给助手的删除命令、删除预览用）：
 * 和页面删除窗同一个删除引擎。实现（server/index.ts）标注这个类型；验收测试在 modules/lifecycle/tests/sockets/。
 */
import type { Actor, Store } from '../../../core/server/index.js';
import type { ArchiveResult } from '../../../core/shared/index.js';
import type { DeletionImpactRow } from '../../shared/index.js';
import type { BusinessRecordOf, RecordEntity } from '../../shared/record-types.js';

export type LifecycleForAdmin = {
  /** 按类型读客户、产品、订单、供应商、采购单、库存品：给了编号只读这几条（空的不读），不给读全部；没登记读法就报错 */
  businessRecords: <E extends RecordEntity>(store: Store, entity: E, ids?: readonly number[], includeArchived?: boolean) => BusinessRecordOf[E][];
  /**
   * 批量归档、恢复这类档案（raw 是动作、确认和各条的编号版本），和页面档案批量归档同一份规则：
   * 归档前要的拦截没登记齐就整批报错，每条按登记的拦截查
   */
  changeLifecycle: <E extends RecordEntity>(store: Store, entity: E, raw: unknown, who: Actor | null | undefined) => ArchiveResult<number>;
  /** 一条一条归档、恢复的结果：有一条没办成就整个 409，说明照原样交回；都办成原样返回 */
  archivedOrConflict: <R extends ArchiveResult<number>>(result: R) => R;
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
