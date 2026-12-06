// 删除规则和库结构对账：删除引擎（modules/lifecycle/server/deletion-plan.ts）按库里的外键找连带行，读行、改行却用各表主人
// 登记的固定 SQL（modules/*/server/deletion.ts 的 registerTableDeletion：readForPlan、按列组合的 update）。
// 给业务表加了外键或镜像列、没同时补登记：readForPlan 少列预览时 500；update 少列组合预览照常、用户点确认才 500。
// 这里按最新结构逐个外键核对，加载正式入口 server/app.ts 装配的全部模块（各模块的删除规则随入口登记）。虚构数据。
import '../../server/app.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { z } from 'zod';
import { Store, many, type DeletionContext } from '../../modules/core/server/index.js';
import { deletionMirror, registeredDeletion, requireDeletionTables } from '../../modules/lifecycle/tests/lifecycle-support-fixture.js';
import { actor } from '../support/actor-fixture.js';

const FIX = '：到登记这张表删除规则的 modules/<模块>/server/deletion.ts（registerTableDeletion）里补';
type ForeignKey = { table: string; parent: string; from: string; to: string; nullable: boolean };

/** 可空外键却走不到通用置空的：父行删了，主人登记的规划在外键步骤（order 60）之前就把子行整行删掉。用不上了测试会提醒删 */
const removedBeforeDetach: { table: string; column: string; why: string }[] = [
  {
    table: 'stock_items',
    column: 'product_id',
    why: '采购库存的规划（order 20）把挂在被删产品上的库存品整行删掉，不留没有产品的成品',
  },
];
const skipsDetach = (table: string, column: string) => removedBeforeDetach.some((s) => s.table === table && s.column === column);

/** 库里全部外键（to 为空是引用父表主键），和删除引擎 schemaFacts 读的是同一份 */
function foreignKeys(db: DatabaseSync): ForeignKey[] {
  const tables = many(db, z.object({ name: z.string() }), "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
  return tables.flatMap(({ name }) => {
    const notNull = new Set(many(db, z.object({ name: z.string(), notnull: z.number() }), "SELECT * FROM pragma_table_info(?, 'main')", name)
      .filter((c) => c.notnull)
      .map((c) => c.name));
    return many(db, z.object({ table: z.string(), from: z.string(), to: z.string().nullable() }), "SELECT * FROM pragma_foreign_key_list(?, 'main')", name)
      .map((r) => ({ table: name, parent: r.table, from: r.from, to: r.to || 'id', nullable: !notNull.has(r.from) }));
  });
}

const registered = (table: string) => {
  try {
    requireDeletionTables([table]);
    return true;
  } catch {
    return false;
  }
};

/** 表主人的 readForPlan 读哪些列：空库里没有行，看它准备的语句的结果列 */
function planColumns(db: DatabaseSync, table: string) {
  const statements: StatementSync[] = [];
  const watched = new Proxy(db, {
    get(target, key) {
      if (key === 'prepare')
        return (sql: string) => {
          const s = target.prepare(sql);
          statements.push(s);
          return s;
        };
      const value: unknown = Reflect.get(target, key);
      return typeof value === 'function' ? (...args: unknown[]): unknown => Reflect.apply(value, target, args) : value;
    },
  });
  registeredDeletion.readPlan(watched, table);
  return new Set(statements.flatMap((s) => s.columns().map((c) => c.name)));
}

/** 非空的全部子集 */
const subsets = <T>(items: T[]): T[][] =>
  items.reduce<T[][]>((all, item) => [...all, ...all.map((s) => [...s, item])], [[]]).filter((s) => s.length);

/**
 * 改一行不存在的行（rowid -1，各列填上占位值，主人改前改后要读的列都有值），在保存点里试，完了撤回；
 * 返回报错说法，认得就是 undefined。主人改前改后的配合报了别的错也照报：那样就没核对到列组合
 */
function tryUpdate(store: Store, table: string, values: Record<string, null | string>) {
  const ctx: DeletionContext = { actor, at: '2026-11-09T00:00:00.000Z', mark: {}, updated: () => [] };
  const columns = many(store.db, z.object({ name: z.string(), type: z.string() }), "SELECT * FROM pragma_table_info(?, 'main')", table);
  const row = Object.fromEntries(columns.map((c) => [c.name, /INT|REAL/.test(c.type) ? 1 : '虚构']));
  store.db.exec('SAVEPOINT delete_rules_probe');
  try {
    registeredDeletion.update(store, ctx, table, { ...row, __rowid: -1 }, values);
    return undefined;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  } finally {
    store.db.exec('ROLLBACK TO delete_rules_probe; RELEASE delete_rules_probe');
  }
}

/** 指向登记了删除规则的表的外键：子表登记了、规划读到外键列和被引用列、登记了镜像的读到 document */
function planProblems(store: Store) {
  const refs = foreignKeys(store.db).filter((r) => registered(r.parent));
  const columns = new Map<string, Set<string>>();
  const read = (t: string) => columns.get(t) ?? columns.set(t, planColumns(store.db, t)).get(t) ?? new Set();
  return refs.flatMap((r) => {
    const at = r.table + '.' + r.from + ' → ' + r.parent + '.' + r.to;
    if (!registered(r.table)) return [at + '：子表 ' + r.table + ' 没登记删除规则' + FIX];
    return [
      ...(read(r.table).has(r.from) ? [] : [at + '：' + r.table + ' 的 readForPlan 没读外键列 ' + r.from + FIX]),
      ...(read(r.parent).has(r.to) ? [] : [at + '：' + r.parent + ' 的 readForPlan 没读被引用列 ' + r.to + FIX]),
      ...(deletionMirror(r.table, r.from) && !read(r.table).has('document')
        ? [at + '：' + r.from + ' 登记了镜像字段，' + r.table + ' 的 readForPlan 没读 document' + FIX]
        : []),
    ];
  });
}

/** 可空外键置空：同一行几个外键可能一起置空（合成一句 UPDATE），有镜像的连同 document；每种列组合主人的 update 都要认得 */
function updateProblems(store: Store) {
  const all = foreignKeys(store.db).filter((r) => r.nullable && registered(r.parent) && registered(r.table));
  const stale = removedBeforeDetach
    .filter((s) => !all.some((r) => r.table === s.table && r.from === s.column))
    .map((s) => s.table + '.' + s.column + ' 已经不是指向已登记表的可空外键，从 removedBeforeDetach 删掉');
  const nullable = all.filter((r) => !skipsDetach(r.table, r.from));
  return [...stale, ...[...new Set(nullable.map((r) => r.table))].flatMap((table) => {
    const cols = [...new Set(nullable.filter((r) => r.table === table).map((r) => r.from))];
    return subsets(cols).flatMap((set) => {
      const values: Record<string, null | string> = Object.fromEntries(set.map((c) => [c, null]));
      if (set.some((c) => deletionMirror(table, c))) values.document = '{}';
      const error = tryUpdate(store, table, values);
      return error ? [table + ' 置空 ' + Object.keys(values).sort().join(',') + '：' + error + FIX + '这个列组合的 update'] : [];
    });
  })];
}

test('库里每个指向已登记表的外键：子表登记了删除规则，readForPlan 读到外键列、父表读到被引用列，有镜像的读到 document', () => {
  const store = new Store(':memory:');
  try {
    assert.deepEqual(planProblems(store), []);
  } finally {
    store.close();
  }
});

test('可空外键几列一起置空（有镜像的连同 document）：每种列组合表主人的 update 都认得', () => {
  const store = new Store(':memory:');
  try {
    assert.deepEqual(updateProblems(store), []);
  } finally {
    store.close();
  }
});

test('回归：给已登记的表加一个可空外键、没补登记，两条对账都报出这张表这一列', () => {
  const store = new Store(':memory:');
  try {
    store.db.exec('ALTER TABLE purchases ADD COLUMN probe_customer_id INTEGER REFERENCES customers(id)');
    assert.deepEqual(
      planProblems(store).map((p) => p.split('：')[1]),
      ['purchases 的 readForPlan 没读外键列 probe_customer_id'],
    );
    assert.deepEqual(
      updateProblems(store).map((p) => p.split('：')[0]),
      ['purchases 置空 probe_customer_id', 'purchases 置空 customer_order_id,probe_customer_id'],
    );
  } finally {
    store.close();
  }
});
