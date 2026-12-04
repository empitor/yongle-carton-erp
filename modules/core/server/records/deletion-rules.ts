import type { DatabaseSync, SQLOutputValue, StatementSync } from 'node:sqlite';
import { z } from 'zod';
import type { Store } from '../storage/db.js';
import type { Actor } from '../http/actor.js';
import { AppError } from '../http/errors.js';
import type { ModuleName } from './kinds/module-names.js';

/*
 * 删除记录、初始化时各模块登记的规则。删除路径（删除归档模块的删除引擎 modules/lifecycle/server/database-maintenance.ts、
 * 数据管理的初始化）只调这里登记的规则，不直接写别的模块的表，也不按模块名点名要谁配合（按表、按记录种类查登记）：
 * - 规划：某条记录删了，哪些行要跟着删、哪些行要解除引用，由知道这层关系的模块判断（只读、只标记）。
 *   单据流转提供已删除的来源单据编号，采购库存决定如何处理相应流水；
 * - 写：删、改自己表里的行，连带的修订记录、版本号由表的主人做；
 * - 记录删掉前要配合的事（比如识别导入给导入记录打“已永久删除”标记）；
 * - 初始化时清空自己的表。
 * 各模块加载时登记（各自的 deletion.ts，由模块的 index.ts 引入）。要用到却没登记的报错，不会悄悄跳过。
 */

// ———————————————————— 删除时的行 ————————————————————

/** 删除时的一行：带 rowid，列由表主人按用途读取，值是库里读出来的原样 */
export type DeletionRow = Record<string, SQLOutputValue> & { __rowid: number };
const sqlValue = z.custom<SQLOutputValue>(
  (v) => v === null || ['number', 'bigint', 'string'].includes(typeof v) || v instanceof Uint8Array,
);
const rowSchema = z.object({ __rowid: z.number() }).catchall(sqlValue);
/** 取删除规划中一列的原始文字。 */
export const textOf = (value: unknown) => (typeof value === 'string' ? value : undefined);
/** 删除时改一行要写的值（列 → 新值），和读出来的值是同一种 */
type DeletionValues = Record<string, SQLOutputValue>;
/** 一次删除的上下文：谁删的、什么时候、这次删除的请求编号 */
export type DeletionContext = {
  actor: Actor;
  at: string;
  mark: Record<string, unknown>;
  /** 这次删除里改过的行（改之前的样子），记录删掉前要配合的模块用它找“刚被解除引用的行” */
  updated(table: string): DeletionRow[];
};

/**
 * 规划时删除引擎提供的视图。rows 读的是整张表（只读规划要用的列），remove、patch 只做标记，
 * 规划完一起交给表的主人写。
 */
export type DeletionGraph = {
  /** 库存处理方式：recalculate 是被删单据的出入库流水一起删、库存重算；preserve 是流水留着、改成“系统维护”流水（来源 database-maintenance） */
  policy: 'preserve' | 'recalculate';
  rows(table: string): DeletionRow[];
  gone(table: string, row: DeletionRow): boolean;
  /** 标成要删；已经标过返回 false */
  remove(table: string, row: DeletionRow): boolean;
  /** related 供影响清单显示某一列具体解除了哪种关联。 */
  patch(table: string, row: DeletionRow, value: DeletionValues, related?: { column: string; field: string }): void;
  /** 这一行加上已经标记的改动 */
  changed(table: string, row: DeletionRow): DeletionRow;
  /** 这张表里标成要删的行的 id */
  ids(table: string): Set<SQLOutputValue>;
  /** 按 id 找行（影响清单起名字用） */
  byId(table: string): Map<SQLOutputValue, DeletionRow>;
  /** 记一笔要按库存处理方式决定去留的流水（0 笔时界面不显示这个选项） */
  countInventoryChoice(): void;
};
export type DeletionPlanner = {
  /** cascade：反复执行直到没有新的要删的行；after：连带范围定了以后执行一次 */
  phase: 'cascade' | 'after';
  /** 同一阶段里按 order 从小到大执行（影响清单和范围摘要的顺序跟着它） */
  order: number;
  /** 返回 true 表示这一轮标了新的要删的行 */
  run(g: DeletionGraph): boolean | void;
};

/** 表的主人登记：这几张表删除时怎么写、规划时要多读哪些列、影响清单里怎么称呼一行 */
export type TableDeletionRules = {
  module: ModuleName;
  /** 每张表由主人提供固定读写操作。 */
  tables: Record<string, {
    /** 随所属记录处理的内部行，参加删除计划和摘要，不单独列给用户。 */
    internal?: true;
    /** 需要另记审计和删除标记的记录。需要外部配合的记录在预览时核对登记。 */
    record?: 'tracked' | 'requires-hook';
    /** 本身未单独记删除审计，但删掉时仍要求核对影响摘要。 */
    independentImpact?: true;
    update?(db: DatabaseSync, rowid: number, values: DeletionValues): ReturnType<StatementSync['run']> | undefined;
    remove(db: DatabaseSync, rowid: number): void;
    readForPlan(db: DatabaseSync): DeletionRow[];
    readSelected?(db: DatabaseSync, id: number, kind: string): DeletionRow | undefined;
    auditEntity?(row: DeletionRow): string;
    readForAudit?(db: DatabaseSync, rowid: number): DeletionRow | undefined;
  }>;
  /**
   * 镜像字段（表 → 外键列 → 写哪些值）：外键置空时主人清掉同一行里的其他引用。
   * 回调读到当前规划中的行，返回值与外键置空合成同一句 UPDATE。
   */
  mirrors?: Record<string, Record<string, (row: DeletionRow) => { column: string; value: SQLOutputValue }>>;
  /** 改一行之前、删一行之前主人要做的（修订记录等），和写在同一个事务里 */
  beforeUpdate?(store: Store, ctx: DeletionContext, table: string, row: DeletionRow, values: DeletionValues): void;
  beforeRemove?(store: Store, ctx: DeletionContext, table: string, row: DeletionRow): void;
  /** 改完一行之后（比如所属采购单、产品的版本号加一） */
  afterUpdate?(store: Store, ctx: DeletionContext, table: string, row: DeletionRow): void;
  /** 影响清单里这一行叫什么（没给就用单号、名称、编号） */
  label?(table: string, row: DeletionRow, g: Pick<DeletionGraph, 'byId'>): string | undefined;
  planners?: DeletionPlanner[];
  /** 选的这几条是不是都是 kind 这一种、还没核对的记录（没核对的有编辑权限就能删，不用超级管理员模式） */
  draftOnly?(store: Store, kind: string, ids: readonly number[]): boolean;
  /**
   * 删完以后重算别处的派生状态（比如订单合计、生产和发货进度），和删除在同一个事务里。每次删除都调，
   * changed 是这次删改过的、属于本份规则里这几张表的行（改之前的样子），一行没动也调（传空）
   */
  afterDeletion?(store: Store, changed: readonly { table: string; row: DeletionRow }[]): void;
};
const tableRules = new Map<string, TableDeletionRules>();
/** 全部登记（只登记规划规则、不登记表的也在这里，规划规则不会因此漏掉） */
const allRules: TableDeletionRules[] = [];
/** 一张表只能登记一次（同一模块再登记也报错，不悄悄盖掉）；先全部核对再写，报错时原来的登记一点不变 */
export function registerTableDeletion(r: TableDeletionRules) {
  const tables = Object.keys(r.tables);
  for (const t of tables) {
    const owner = tableRules.get(t);
    if (owner) throw new AppError(t + ' 表的删除规则已由' + owner.module + '登记，不能再登记一次。', 500);
  }
  for (const t of tables) tableRules.set(t, r);
  allRules.push(r);
}
const unregistered = (table: string) =>
  new AppError('删除要改“' + table + '”表，但它所属的模块没有登记删除规则。', 500);
function rulesOf(table: string) {
  const r = tableRules.get(table);
  if (!r) throw unregistered(table);
  return r;
}
/** 规划完就查：要删、要改的每张表都有主人登记了写法（预览时就报，不等用户点了确认） */
export function requireDeletionTables(tables: Iterable<string>) {
  for (const t of tables) if (!tableRules.has(t)) throw unregistered(t);
}
export function deletionPlanners(phase: DeletionPlanner['phase']) {
  return allRules
    .flatMap((r) => r.planners || [])
    .filter((p) => p.phase === phase)
    .sort((a, b) => a.order - b.order);
}
/** 对应的表主人是否登记了随外键一起清除的字段 */
export function deletionMirror(table: string, column: string) {
  return tableRules.get(table)?.mirrors?.[table]?.[column];
}
export function deletionLabel(table: string, row: DeletionRow, g: Pick<DeletionGraph, 'byId'>) {
  return tableRules.get(table)?.label?.(table, row, g);
}

const patchFields = (values: DeletionValues) => Object.keys(values).sort().join(',');
/** 改一行：由表主人处理列组合、修订记录与版本号。 */
function deletionUpdate(store: Store, ctx: DeletionContext, table: string, row: DeletionRow, values: DeletionValues) {
  if (!Object.keys(values).length) return;
  const r = rulesOf(table);
  r.beforeUpdate?.(store, ctx, table, row, values);
  if (!r.tables[table].update?.(store.db, row.__rowid, values))
    throw new AppError('删除规则未登记“' + table + '”表的列组合：' + patchFields(values) + '。', 500);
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
  const draftOnly = tableRules.get(table)?.draftOnly;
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
  for (const r of allRules)
    r.afterDeletion?.(
      store,
      changed.filter((c) => Object.hasOwn(r.tables, c.table)),
    );
}
/** 删除引擎写表用的几样（删除归档模块用）：改一行、删一行、是不是全是没核对的、删后重算 */
export const deletionOps = {
  patchFields,
  rowSchema,
  listed(table: string) {
    return !rulesOf(table).tables[table].internal;
  },
  recordPolicy(table: string) {
    return tableRules.get(table)?.tables[table]?.record;
  },
  independentImpact(table: string) {
    return tableRules.get(table)?.tables[table]?.independentImpact === true;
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

/** 某种记录（orders、products……）删掉前，别的模块要做的事。删除引擎在删这条记录之前调 */
type RecordDeletedHook = (store: Store, ctx: DeletionContext, id: number) => void;
const recordHooks = new Map<string, { module: ModuleName; hook: RecordDeletedHook }[]>();
export function registerRecordDeletion(module: ModuleName, entity: string, hook: RecordDeletedHook) {
  recordHooks.set(entity, [...(recordHooks.get(entity) || []), { module, hook }]);
}
/**
 * 这种记录删掉前一定要有模块配合（比如删订单时识别导入要给导入记录打标记）：规划时就查有没有登记，
 * 配合的模块没加载就报错，不会删了以后留下指着已删订单的导入记录
 */
export function requireRecordDeletionHook(entity: string) {
  if (!recordHooks.get(entity)?.length)
    throw new AppError('删除“' + entity + '”记录前要别的模块配合，但没有模块登记删前要做的事，可能是它没有加载。', 500);
}
export function beforeRecordDeleted(store: Store, ctx: DeletionContext, entity: string, id: number) {
  for (const { hook } of recordHooks.get(entity) || []) hook(store, ctx, id);
}

// ———————————————————— 初始化 ————————————————————

/**
 * 初始化（清空业务数据）时各模块登记自己表的计数与清空操作。
 * 每张表的两个操作须使用同一个清空范围，按登记顺序执行。
 */
export type ResetRules = {
  module: ModuleName;
  /** 清空顺序：小的先清（先清引用别人的表） */
  priority: number;
  tables: Readonly<Record<string, {
    /** 随所属记录清空的内部行，不计进清空报告的业务记录数。 */
    internal?: true;
    /** 在系统状态中显示主要记录数时的顺序。 */
    systemStatusRank?: number;
    count(db: Store['db']): number;
    clear(db: Store['db']): void;
  }>>;
  /** 同一事务内完成本模块的后处理 */
  after?(store: Store): void;
  /** 由调用方展示并要求明确确认的记录键和版本 */
  protectedRows?(store: Store): { key: string; version: number }[];
};
const resetRules = new Map<string, ResetRules>();
export function registerReset(r: ResetRules) {
  for (const table of Object.keys(r.tables))
    if (!/^\w+$/.test(table)) throw new AppError(r.module + '登记的清空表名不对：' + table, 500);
  // 同一个模块可以按外键依赖分几次清。重复登记同一段会盖掉清理操作，因此直接报错。
  const key = r.module + ':' + r.priority;
  if (resetRules.has(key))
    throw new AppError(r.module + '模块的清空规则第 ' + r.priority + ' 段已经登记过，不能再登记一次（会盖掉前一段）。', 500);
  resetRules.set(key, r);
}
/**
 * 参加初始化的模块：modules 是必须登记了的（没登记报错，不会悄悄少清一块）；另外登记了的模块也一起清，
 * 新模块登记了就会参加。由调用方指定排除范围。
 */
export function resetParticipants(required: readonly ModuleName[], excluded: readonly ModuleName[] = []) {
  const registered = new Set([...resetRules.values()].map((r) => r.module));
  const missing = required.filter((m) => !registered.has(m));
  if (missing.length) throw new AppError('初始化要' + missing.join('、') + '模块配合，但它们没有加载。', 500);
  return [...resetRules.values()]
    .filter((r) => !excluded.includes(r.module))
    .sort((a, b) => a.priority - b.priority);
}
/** 各张表现在有多少条（按清空语句的同一个条件数） */
export function resetCounts(store: Store, r: ResetRules, scope: 'all' | 'reported' = 'all'): Record<string, number> {
  return Object.fromEntries(Object.entries(r.tables)
    .filter(([, operation]) => scope === 'all' || !operation.internal)
    .map(([table, operation]) => [table, operation.count(store.db)]));
}
export function resetClear(store: Store, r: ResetRules) {
  for (const operation of Object.values(r.tables)) operation.clear(store.db);
  r.after?.(store);
}
