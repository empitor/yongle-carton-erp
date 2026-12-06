import type { DatabaseSync } from 'node:sqlite';
import type { Store } from '../../core/server/index.js';
import { AppError, deletionOps, deletionRegistry } from '../../core/server/index.js';
import type { DeletionContext, DeletionGraph, DeletionRow } from '../../core/server/index.js';

/*
 * 删除引擎按各模块登记的删除规则（登记口子在基础 modules/core/server/records/deletion-rules.ts，经 deletionRegistry 读）
 * 规划、读行、写表：不直接写别的模块的表，也不按模块名点名要谁配合（按表、按记录种类查登记）。
 * 要用到却没登记的报错，不会悄悄跳过。
 */

type TableDeletionRules = NonNullable<ReturnType<typeof deletionRegistry.table>>;
type DeletionPlanner = NonNullable<TableDeletionRules['planners']>[number];
/** 删除时改一行要写的值（列 → 新值），和读出来的值是同一种 */
type DeletionValues = Parameters<typeof deletionOps.patchFields>[0];

const unregistered = (table: string) =>
  new AppError('删除要改“' + table + '”表，但它所属的模块没有登记删除规则。', 500);
function rulesOf(table: string) {
  const r = deletionRegistry.table(table);
  if (!r) throw unregistered(table);
  return r;
}
/** 规划完就查：要删、要改的每张表都有主人登记了写法（预览时就报，不等用户点了确认） */
export function requireDeletionTables(tables: Iterable<string>) {
  for (const t of tables) if (!deletionRegistry.table(t)) throw unregistered(t);
}
export function deletionPlanners(phase: DeletionPlanner['phase']) {
  return deletionRegistry.all()
    .flatMap((r) => r.planners || [])
    .filter((p) => p.phase === phase)
    .sort((a, b) => a.order - b.order);
}
/** 对应的表主人是否登记了随外键一起清除的字段 */
export function deletionMirror(table: string, column: string) {
  return deletionRegistry.table(table)?.mirrors?.[table]?.[column];
}
export function deletionLabel(table: string, row: DeletionRow, g: Pick<DeletionGraph, 'byId'>) {
  return deletionRegistry.table(table)?.label?.(table, row, g);
}

/** 改一行：由表主人处理列组合、修订记录与版本号。 */
function deletionUpdate(store: Store, ctx: DeletionContext, table: string, row: DeletionRow, values: DeletionValues) {
  if (!Object.keys(values).length) return;
  const r = rulesOf(table);
  r.beforeUpdate?.(store, ctx, table, row, values);
  if (!r.tables[table].update?.(store.db, row.__rowid, values))
    throw new AppError('删除规则未登记“' + table + '”表的列组合：' + deletionOps.patchFields(values) + '。', 500);
  r.afterUpdate?.(store, ctx, table, row);
}
/** 删一行：交给表的主人 */
function deletionRemove(store: Store, ctx: DeletionContext, table: string, row: DeletionRow) {
  const r = rulesOf(table);
  r.beforeRemove?.(store, ctx, table, row);
  r.tables[table].remove(store.db, row.__rowid);
}
/** 选的记录是不是全是还没核对的：问表的主人登记的 draftOnly，没登记就报错（不当成“不是”悄悄要更高的权限） */
function isDraftDeletion(store: Store, table: string, kind: string, ids: readonly number[]) {
  const draftOnly = deletionRegistry.table(table)?.draftOnly;
  if (!draftOnly)
    throw new AppError('判断“' + table + '”是否全是未核对记录前没有模块登记规则，可能是所属模块没有加载。', 500);
  return draftOnly(store, kind, ids);
}
/**
 * 每次删完：登记了删后重算的规则按登记顺序都调一次，各自只拿到自己表里删改过的行（一行没动也调）。
 * requiredTables 是一定要有主人登记删后重算的表（没登记报错，不会悄悄少算一块）
 */
function afterTableDeletion(
  store: Store,
  changed: readonly { table: string; row: DeletionRow }[],
  requiredTables: readonly string[] = [],
) {
  for (const t of requiredTables)
    if (!rulesOf(t).afterDeletion)
      throw new AppError('删改“' + t + '”后需要重算派生状态，但所属模块没有登记删后重算规则。', 500);
  for (const r of deletionRegistry.all())
    r.afterDeletion?.(
      store,
      changed.filter((c) => Object.hasOwn(r.tables, c.table)),
    );
}
/** 删除引擎按登记读、写表用的几样：列不列给用户、记录怎么记、读计划和读选中的行、审计、改一行、删一行、是不是全是没核对的、删后重算 */
export const registeredDeletion = {
  listed(table: string) {
    return !rulesOf(table).tables[table].internal;
  },
  recordPolicy(table: string) {
    return deletionRegistry.table(table)?.tables[table]?.record;
  },
  independentImpact(table: string) {
    return deletionRegistry.table(table)?.tables[table]?.independentImpact === true;
  },
  readPlan(db: DatabaseSync, table: string) {
    return rulesOf(table).tables[table].readForPlan(db);
  },
  readSelected(db: DatabaseSync, table: string, id: number, kind: string) {
    const read = rulesOf(table).tables[table].readSelected;
    if (!read) throw new AppError('“' + table + '”表没有登记删除时按编号读取记录的规则。', 500);
    return read(db, id, kind);
  },
  auditEntity(table: string, row: DeletionRow) {
    return rulesOf(table).tables[table].auditEntity?.(row) ?? table;
  },
  readAudit(db: DatabaseSync, table: string, rowid: number) {
    const read = rulesOf(table).tables[table].readForAudit;
    if (!read) throw new AppError('“' + table + '”表没有登记删除审计的读取规则。', 500);
    return read(db, rowid);
  },
  update: deletionUpdate,
  remove: deletionRemove,
  isDraft: isDraftDeletion,
  after: afterTableDeletion,
};

// ———————————————————— 记录删掉前要配合的事 ————————————————————

/**
 * 这种记录删掉前一定要有模块配合（比如删订单时识别导入要给导入记录打标记）：规划时就查有没有登记，
 * 配合的模块没加载就报错，不会删了以后留下指着已删订单的导入记录
 */
export function requireRecordDeletionHook(entity: string) {
  if (!deletionRegistry.recordHooks(entity).length)
    throw new AppError('删除“' + entity + '”记录前要别的模块配合，但没有模块登记删前要做的事，可能是它没有加载。', 500);
}
export function beforeRecordDeleted(store: Store, ctx: DeletionContext, entity: string, id: number) {
  for (const hook of deletionRegistry.recordHooks(entity)) hook(store, ctx, id);
}
