// “假装业务变了”：跨模块测试（主要是财务）要的业务单据、库存流水、采购退货、库存品变更统一经这里调用。
// 具体表结构与损坏数据操作已收回各自的表主人夹具（modules/flow/tests/flow-changes-fixture.ts、modules/operations/tests/stock-changes-fixture.ts），
// 这里只做组合转发，不直接触碰任何业务表 SQL 或模块内部文件。
import type { Actor, Store } from '../../modules/core/server/index.js';
import { flowChanges, type MirroredFields } from '../../modules/flow/tests/flow-changes-fixture.js';
import { stockChanges } from '../../modules/operations/tests/stock-changes-fixture.js';
import { actor as defaultActor } from './actor-fixture.js';

export type { MirroredFields };

/** 财务等跨模块测试“假装业务变了”的统一入口；who 是经手人（不给是虚构管理员） */
export function businessChanges(store: Store, who: Actor = defaultActor) {
  return {
    ...flowChanges(store, who),
    ...stockChanges(store, who),
  };
}
