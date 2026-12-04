// 采购库存查询计划：stock_movements 索引在新建与重开库后保持一致，余额与期初汇总只走覆盖索引不回表。
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Store, type Actor } from '../../core/server/index.js';
import { pageActor } from '../../../tests/support/actor-fixture.js';
import { businessBase } from '../../../tests/support/business-base-fixture.js';

const actor: Actor = pageActor({ id: 'perf-operator', name: '虚构测试操作员', permissions: ['business:edit'] });

/** 运行 run 时发出的 SQL 语句和 run 的结果 */
function sqlOf<T>(store: Store, run: () => T) {
  const seen: string[] = [],
    prepare = store.db.prepare.bind(store.db);
  store.db.prepare = (sql: string) => {
    seen.push(sql);
    return prepare(sql);
  };
  try {
    return { seen, result: run() };
  } finally {
    store.db.prepare = prepare;
  }
}

/** 一句的查询计划（参数都填 fill，不执行） */
const planOf = (store: Store, sql: string, fill: string | number = 1) =>
  store.db
    .prepare('EXPLAIN QUERY PLAN ' + sql)
    .all(...Array<string | number>((sql.match(/\?/g) || []).length).fill(fill))
    .map((r) => String(r.detail))
    .join(' | ');

test('库存流水日期索引新库就有，重新打开不变', () => {
  const dir = mkdtempSync(join(tmpdir(), 'erp-perf-stock-index-'));
  try {
    const file = join(dir, 'erp.sqlite');
    const names = (store: Store) =>
      store.db
        .prepare("SELECT name FROM sqlite_schema WHERE type='index' AND name='stock_movements_date' ORDER BY name")
        .all()
        .map((r) => r.name);
    const first = new Store(file);
    assert.deepEqual(names(first), ['stock_movements_date']);
    first.close();
    const again = new Store(file);
    assert.deepEqual(names(again), ['stock_movements_date']);
    again.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('库存余额、期初只读覆盖索引，不回表读流水', () => {
  const store = new Store(':memory:');
  try {
    const base = businessBase(actor, store),
      { ops } = base,
      item = base.raw({ name: '虚构覆盖索引纸板' }, { quantity: '10', date: '2026-10-01' });
    // 记下库存列表和单个余额实际发出的流水汇总语句，再看它们的查询计划
    const { seen } = sqlOf(store, () => {
      assert.equal(ops.items(true)[0].id, item.id);
      assert.equal(ops.balance(item.id), 10000);
    });
    const sums = seen.filter((sql) => /SUM\(delta_units\)/i.test(sql) && sql.includes('FROM stock_movements'));
    assert.equal(sums.length, 2, '全部余额、单个余额各一句');
    const plan = (sql: string) => planOf(store, sql, item.id);
    for (const sql of sums) assert.match(plan(sql), /USING COVERING INDEX stock_movements_item/, sql);
    // 成本计算取期初结存的写法（modules/finance/server/costing.ts）：某个库存品某天以前的变动合计
    assert.match(
      plan('SELECT sum(x.delta_units) FROM stock_movements x WHERE x.item_id=? AND x.date<?'),
      /USING COVERING INDEX stock_movements_item \(item_id=\? AND date<\?\)/,
    );
  } finally {
    store.close();
  }
});
