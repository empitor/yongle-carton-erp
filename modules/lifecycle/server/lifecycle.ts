import type { Actor } from '../../core/server/index.js';
import type { Store } from '../../core/server/index.js';
import { AppError, changeArchive, recordArchiveTarget } from '../../core/server/index.js';
import type { RecordEntity } from '../shared/record-types.js';
import { type ArchiveResult } from '../../core/shared/index.js';
import { businessRecord, registerRecordReader, type BusinessRecordOf, type ModuleName } from './records.js';
import { registerInventoryDeletion } from './inventory-deletion.js';
import { registerImpactDisplay } from './impact-display.js';

/**
 * 一条“什么时候不能归档”：由知道这层关系的模块登记（各自的 deletion.ts）。同一类记录的几条按 order 从小到大查，
 * 第一条返回说明的就拦下，说明照原样给人看；返回 null 是这条不拦。
 */
export type ArchiveBlocker<E extends RecordEntity = RecordEntity> = {
  module: ModuleName;
  entity: E;
  order: number;
  check(store: Store, id: number, row: BusinessRecordOf[E]): string | null;
};

/** 各类记录登记了的拦截，按 order 排好 */
const blockers: { [E in RecordEntity]: ArchiveBlocker<E>[] } = {
  customers: [],
  products: [],
  orders: [],
  suppliers: [],
  purchases: [],
  stock_items: [],
};

/** 登记一条归档拦截；同一模块、同一类记录、同一个 order 再登记就报错，不悄悄盖掉 */
export function registerArchiveBlocker<E extends RecordEntity>(blocker: ArchiveBlocker<E>) {
  const list = blockers[blocker.entity];
  if (list.some((b) => b.module === blocker.module && b.order === blocker.order))
    throw new AppError(blocker.module + '登记的“' + blocker.entity + '”归档拦截第 ' + blocker.order + ' 条已经登记过。', 500);
  list.push(blocker);
  list.sort((a, b) => a.order - b.order);
}

/** 业务模块往删除归档登记的口子。 */
export const lifecycleRegistry = {
  registerReader: registerRecordReader, registerArchiveBlocker, registerInventoryDeletion, registerImpactDisplay,
};

/**
 * 这几类记录归档前一定要查过的每一条（哪个模块登记的第几条）：缺一条就报错，
 * 不会因为模块没加载、少登记一条把不该归档的归档了
 */
const REQUIRED_ARCHIVE_BLOCKERS: Partial<Record<RecordEntity, readonly { module: ModuleName; order: number }[]>> = {
  orders: [
    { module: '单据流转', order: 10 }, // 挂着没核对的单据
    { module: '客户产品订单', order: 20 }, // 还没发完货
  ],
  purchases: [
    { module: '单据流转', order: 10 }, // 挂着没核对的单据
    { module: '单据流转', order: 20 }, // 还没到齐
  ],
  stock_items: [
    { module: '单据流转', order: 10 }, // 挂着没核对的单据
    { module: '采购库存', order: 20 }, // 库存不是零
    { module: '单据流转', order: 30 }, // 成品还有没做完的生产任务
    { module: '采购库存', order: 40 }, // 还有没到齐的采购
  ],
};

/** 归档前查：这类记录一定要有的拦截都登记了，缺的报错写明是哪个模块的第几条 */
function requireArchiveBlockers(entity: RecordEntity) {
  const list: readonly ArchiveBlocker[] = blockers[entity];
  const missing = (REQUIRED_ARCHIVE_BLOCKERS[entity] ?? []).filter(
    (need) => !list.some((b) => b.module === need.module && b.order === need.order),
  );
  if (missing.length)
    throw new AppError(
      '归档“' +
        entity +
        '”前要' +
        missing.map((m) => m.module + '模块的第 ' + m.order + ' 条').join('、') +
        '拦截规则，但没有登记，可能是模块没有加载。',
      500,
    );
}

/** 档案什么时候不能归档（客户、产品、订单、供应商、采购单、库存品）；做法和说法在 modules/core/server/records/archive.ts */
function blocked<E extends RecordEntity>(store: Store, entity: E, id: number, row: BusinessRecordOf[E]): string | null {
  const list = blockers[entity];
  for (const b of list) {
    const reason = b.check(store, id, row);
    if (reason) return reason;
  }
  return null;
}

/**
 * 归档、恢复客户、产品、订单、供应商、采购单、库存品：只打标记，记录仍在业务表里。
 * 归档前先查必需的拦截登记齐没齐（缺了整批报 500、一条不写）；恢复不查拦截
 */
export function changeLifecycle<E extends RecordEntity>(store: Store, entity: E, raw: unknown, who: Actor | null | undefined) {
  return changeArchive(
    raw,
    who,
    recordArchiveTarget(store, {
      load: (id) => {
        const row = businessRecord(store, entity, id, true);
        return row ? { entity, version: row.version, row } : undefined;
      },
      ready: (archive) => {
        if (archive) requireArchiveBlockers(entity);
      },
      blocked: (id, row) => blocked(store, entity, id, row),
    }),
  );
}

/** 一条一条归档、恢复时（数据管理、助手）：这条没办成就整个请求 409，说明照原样交回 */
export function archivedOrConflict<R extends ArchiveResult<number>>(result: R) {
  if (result.results.some((r) => !r.success)) throw new AppError(result.results.map((r) => r.message).join('；'), 409);
  return result;
}
