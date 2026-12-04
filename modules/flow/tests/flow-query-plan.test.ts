// 单据流转查询计划：flow_sources / flow_refs 索引新建与重开保持一致，flow_documents 按镜像列查询均走索引不扫全表。
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Store } from '../../core/server/index.js';
import { FlowService } from '../server/index.js';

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

test('单据原件与关联索引新库就有，重新打开不变，按摘要查原件走索引', () => {
  const dir = mkdtempSync(join(tmpdir(), 'erp-perf-flow-index-'));
  try {
    const file = join(dir, 'erp.sqlite');
    const names = (store: Store) =>
      store.db
        .prepare("SELECT name FROM sqlite_schema WHERE type='index' AND name IN ('flow_sources_hash','flow_refs_purchase') ORDER BY name")
        .all()
        .map((r) => r.name);
    const first = new Store(file);
    assert.deepEqual(names(first), ['flow_refs_purchase', 'flow_sources_hash']);
    first.close();
    const again = new Store(file);
    assert.deepEqual(names(again), ['flow_refs_purchase', 'flow_sources_hash']);
    assert.match(
      String(
        again.db
          .prepare("EXPLAIN QUERY PLAN SELECT id FROM flow_sources WHERE hash='x'")
          .all()
          .map((r) => r.detail)
          .join(' '),
      ),
      /flow_sources_hash/,
    );
    again.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('单据按镜像列查都走索引：今日页送货分三段各用各的索引、合并后按主键取，不扫全部送货单；批次的到货单按列找', () => {
  const store = new Store(':memory:');
  try {
    const flow = new FlowService(store);
    const { seen } = sqlOf(store, () => flow.list('delivery', false, '2026-10-08'));
    const plan = (sql: string) => planOf(store, sql, '2026-10-08');
    // 新库没有统计信息（没跑过 ANALYZE）时也得是这个计划
    const union = seen.find((sql) => sql.includes('UNION') && sql.includes("kind='delivery'"));
    assert.ok(union, '今日页送货是三段合并的一句');
    const delivery = plan(union);
    assert.match(delivery, /SEARCH flow_documents USING INTEGER PRIMARY KEY \(rowid=\?\)/, delivery);
    assert.match(delivery, /INDEX flow_documents_kind \(kind=\? AND status=\?\)/, '待送货的');
    assert.match(delivery, /INDEX flow_documents_kind \(kind=\? AND status=\? AND date>\?\)/, '本月已出库的');
    assert.match(delivery, /INDEX flow_documents_plan \(kind=\? AND planned_date=\?\)/, '计划在这天的');
    assert.doesNotMatch(delivery, /SCAN flow_documents|flow_documents_kind \(kind=\?\)/, '不扫全部送货单：' + delivery);
    // 订货批次详情和“批次是否已空”（modules/operations/server/batches.ts）的写法
    assert.match(plan('SELECT id,number,date,status,document FROM flow_documents WHERE order_batch_id=? ORDER BY date,id'), /INDEX flow_documents_batch \(order_batch_id=\?\)/);
    assert.match(plan('SELECT 1 FROM flow_documents WHERE order_batch_id=? LIMIT 1'), /INDEX flow_documents_batch \(order_batch_id=\?\)/);
    // 某天的生产任务（modules/flow/server/daily.ts）：只在生产任务里找，不扫别的单据
    assert.match(plan("SELECT id FROM flow_documents WHERE kind='task' AND (date=? OR planned_date=?)"), /INDEX flow_documents_(kind|plan)/);
  } finally {
    store.close();
  }
});
