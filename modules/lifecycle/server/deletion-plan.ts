import { z } from 'zod';
import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import { type Store } from '../../core/server/index.js';
import { AppError, many, previewDigest } from '../../core/server/index.js';
import type { DeletionGraph, DeletionRow as Row } from '../../core/server/index.js';
import { deletionBusiness } from '../shared/deletion-business.js';
import { impactList, inventoryFigures, type RelatedFields } from './deletion-impact.js';
import { inventoryDeletion } from './inventory-deletion.js';
import { deletionMirror, deletionPlanners, registeredDeletion, requireDeletionTables, requireRecordDeletionHook } from './registered-deletion.js';

/*
 * 删除范围（删除引擎的规划部分，只读）：选了哪些记录，按数据库外键和各模块登记的删除规则（registered-deletion.ts 按登记读）
 * 算出连带删哪些行、解除哪些引用，带影响清单和范围摘要。真删在 database-maintenance.ts。
 */

/** 选了哪些记录：按装配时登记的业务规则（deletionBusiness）给出的结构 */
type Selection = z.output<ReturnType<typeof deletionBusiness>['deletionSelection']>;
/** 删除时改一行要写的值（列 → 新值） */
type DeletionValues = Parameters<DeletionGraph['patch']>[2];
/** 数据库外键：子表 table 的 from 列引用父表 parent 的 to 列 */
type ForeignKey = { table: string; parent: string; from: string; to: string };

const tableName = z.object({ name: z.string() });
/** PRAGMA foreign_key_list：to 为空表示引用父表的主键 */
const foreignKeyRow = z.object({ table: z.string(), from: z.string(), to: z.string().nullable() });
const columnInfo = z.object({ name: z.string(), notnull: z.number() });
/** 通用的外键规划夹在各模块登记的规划中间的位置：order 小于它的先跑，其余后跑 */
const FOREIGN_KEY_ORDER = 60;

/** 取 map 里 key 的值，没有就建一个放进去 */
function entry<K, V>(map: Map<K, V>, key: K, create: () => V): V {
  const found = map.get(key);
  if (found !== undefined) return found;
  const made = create();
  map.set(key, made);
  return made;
}
/** 按表名算一次、记住结果 */
function perTable<V>(compute: (table: string) => V) {
  const cache = new Map<string, V>();
  return (table: string) => entry(cache, table, () => compute(table));
}

/** 库的结构：全部外键和列能不能为空。规划用的行由各表主人读取。 */
function schemaFacts(db: DatabaseSync) {
  const tables = many(db, tableName, "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'");
  const refs: ForeignKey[] = tables.flatMap(({ name: t }) =>
    many(db, foreignKeyRow, 'SELECT * FROM pragma_foreign_key_list(?, \'main\')', t).map((r) => ({
      table: t,
      parent: r.table,
      from: r.from,
      to: r.to || 'id',
    })),
  );
  const info = perTable((t) => many(db, columnInfo, 'SELECT * FROM pragma_table_info(?, \'main\')', t));
  const nullable = (t: string, column: string) => !info(t).find((r) => r.name === column)?.notnull;
  return { refs, nullable };
}
type SchemaFacts = ReturnType<typeof schemaFacts>;

function referencedValue(row: Row, table: string, column: string) {
  if (!Object.hasOwn(row, column)) throw new AppError('删除规划读取“' + table + '”缺少关联列“' + column + '”。', 500);
  return row[column];
}

/** 规划的过程：读过的整表、标成要删的行、要改的值、单据 JSON 里解除的是哪种关联；只标记，不写库 */
function planState(db: DatabaseSync, policy: Selection['inventoryPolicy']) {
  const rows = perTable((t) => registeredDeletion.readPlan(db, t));
  const removed = new Map<string, Set<number>>(),
    patches = new Map<string, Map<number, DeletionValues>>(),
    relatedFields: RelatedFields = new Map();
  const gone = (t: string, row: Row) => removed.get(t)?.has(row.__rowid) ?? false;
  const remove = (t: string, row: Row) => {
    const set = entry(removed, t, () => new Set<number>());
    if (set.has(row.__rowid)) return false;
    set.add(row.__rowid);
    return true;
  };
  const patch: DeletionGraph['patch'] = (t, row, value, related) => {
    const map = entry(patches, t, () => new Map<number, DeletionValues>());
    map.set(row.__rowid, { ...map.get(row.__rowid), ...value });
    if (related) {
      const byRow = entry(relatedFields, t, () => new Map<number, Map<string, Set<string>>>());
      const byColumn = entry(byRow, row.__rowid, () => new Map<string, Set<string>>());
      entry(byColumn, related.column, () => new Set<string>()).add(related.field);
    }
  };
  // 标成要删的行里某一列的值；表里没有要删的行就不必读它（父表可能是存大文件的表）
  const removedRows = (t: string) => removed.get(t)?.size ? rows(t).filter((r) => gone(t, r)) : [];
  const removedValues = (t: string, column: string) =>
    new Set(removedRows(t).map((r) => referencedValue(r, t, column)));
  let inventoryChoice = 0;
  const g: DeletionGraph = {
    policy,
    rows,
    gone,
    remove,
    patch,
    changed: (t, row) => ({ ...row, ...patches.get(t)?.get(row.__rowid) }),
    ids: (t) => new Set(removedRows(t).map((r) => r.id)),
    byId: perTable((t) => new Map<SQLOutputValue, Row>(rows(t).map((r) => [r.id, r]))),
    // 有几笔流水要看“库存处理方式”决定去留；0 笔时界面不显示这个选项
    countInventoryChoice: () => void inventoryChoice++,
  };
  const byRowid = perTable((t) => new Map<number, Row>(rows(t).map((r) => [r.__rowid, r])));
  const rowOf = (t: string, rowid: number) => {
    const row = byRowid(t).get(rowid);
    if (!row) throw new Error('删除规划要改的行不在 ' + t + ' 表里（rowid ' + rowid + '）');
    return row;
  };
  return {
    g,
    patch,
    removedValues,
    relatedFields,
    inventoryChoice: () => inventoryChoice,
    deletions: () =>
      [...removed].flatMap(([t, set]) =>
        rows(t)
          .filter((r) => set.has(r.__rowid))
          .map((r) => ({ table: t, row: r })),
      ),
    updates: () =>
      [...patches].flatMap(([t, map]) =>
        [...map]
          .filter(([rowid]) => !removed.get(t)?.has(rowid))
          .map(([rowid, value]) => ({ table: t, row: rowOf(t, rowid), value })),
      ),
  };
}
type PlanState = ReturnType<typeof planState>;

/**
 * 数据库外键：拥有型子记录删除，可空引用解除，不把历史状态作为删除条件。
 * 这一步是通用的，夹在各模块登记的规划中间（FOREIGN_KEY_ORDER）。返回这一轮有没有标新的要删的行。
 */
function foreignKeyStep(state: PlanState, facts: SchemaFacts) {
  const { g } = state;
  // 外键和表主人登记的镜像一起清掉，合成一句 UPDATE。影响清单用这个外键列的叫法，不再算一项。
  const detach = (ref: ForeignKey, row: Row) => {
    state.patch(ref.table, row, { [ref.from]: null });
    const mirror = deletionMirror(ref.table, ref.from);
    if (mirror) {
      const { column, value } = mirror(g.changed(ref.table, row));
      g.patch(ref.table, row, { [column]: value }, { column, field: ref.from });
    }
  };
  return () => {
    let progress = false;
    for (const ref of facts.refs) {
      const values = state.removedValues(ref.parent, ref.to);
      if (!values.size) continue;
      for (const row of g.rows(ref.table)) {
        if (g.gone(ref.table, row) || !values.has(referencedValue(g.changed(ref.table, row), ref.table, ref.from))) continue;
        if (facts.nullable(ref.table, ref.from)) detach(ref, row);
        else progress = g.remove(ref.table, row) || progress;
      }
    }
    return progress;
  };
}

/** 连带范围：各模块登记的规划和外键规划反复跑到没有新的要删的行，再跑一次“范围定了以后”的规划 */
function runPlanners(g: DeletionGraph, foreignKeys: () => boolean) {
  const cascade = [
    ...deletionPlanners('cascade').filter((p) => p.order < FOREIGN_KEY_ORDER),
    { run: foreignKeys },
    ...deletionPlanners('cascade').filter((p) => p.order >= FOREIGN_KEY_ORDER),
  ];
  let progress = true;
  while (progress) {
    progress = false;
    for (const step of cascade) progress = !!step.run(g) || progress;
  }
  // 连带范围定了以后：被删单据的库存流水按库存处理方式处理、单据里失效的流水编号、没人用的唛头文件
  for (const step of deletionPlanners('after')) step.run(g);
}

/** 选中的记录：不存在、版本变了、单据种类不对都按“记录不存在或版本已改变”拦下 */
function selectedRows(db: DatabaseSync, table: string, selection: Selection) {
  if (new Set(selection.items.map((r) => r.id)).size !== selection.items.length)
    throw new AppError('重复选择记录。');
  return selection.items.map((item) => {
    const r = registeredDeletion.readSelected(db, table, item.id, selection.module);
    if (!r || r.version !== item.version)
      throw new AppError('记录不存在或版本已改变，请刷新。', 409);
    return r;
  });
}

type Deletion = { table: string; row: Row };
/** 除了选中的记录本身，还删别的业务记录、改别的行或删库存流水 */
function independentImpact(table: string, selection: Selection, deletions: Deletion[], updated: number) {
  return (
    deletions.some(
      ({ table: t, row: r }) =>
        !!registeredDeletion.recordPolicy(t) && (t !== table || !selection.items.some((i) => i.id === r.id)),
    ) ||
    updated > 0 ||
    deletions.some((r) => registeredDeletion.independentImpact(r.table))
  );
}

/** 算一次删除的范围（不写库）：预览和真删前各算一次，两次的摘要要一样 */
export function planDeletion(store: Store, raw: unknown) {
  // 各模块的删除规则由它们加载时登记；不按模块名点名，规划完按要删、要改的表查登记（下面 requireDeletionTables）
  const selection = deletionBusiness().deletionSelection.parse(raw),
    db = store.db;
  const table = deletionBusiness().deletionModuleTable(selection.module);
  const facts = schemaFacts(db),
    state = planState(db, selection.inventoryPolicy);
  for (const r of selectedRows(db, table, selection)) state.g.remove(table, r);
  runPlanners(state.g, foreignKeyStep(state, facts));
  const deletions = state.deletions(),
    updates = state.updates();
  // 预览时核对主人登记的删改方法，以及它要求的删前配合。
  requireDeletionTables(new Set([...deletions, ...updates].map((r) => r.table)));
  for (const deletedTable of new Set(deletions.map((r) => r.table)))
    if (registeredDeletion.recordPolicy(deletedTable) === 'requires-hook') requireRecordDeletionHook(deletedTable);
  const impact = impactList(state.g, deletions, updates, state.relatedFields);
  const digest = previewDigest({
    selection,
    deletions,
    updates,
    stock: inventoryDeletion().digest(state.g.rows),
  });
  return {
    selection,
    table,
    deletions,
    updates,
    digest,
    impact,
    hasIndependentImpact: independentImpact(table, selection, deletions, updates.length),
    inventoryChoice: state.inventoryChoice(),
    inventory: inventoryFigures(selection, table, deletions, updates, state.g),
  };
}
