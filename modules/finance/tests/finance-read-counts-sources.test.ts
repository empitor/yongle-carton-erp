// 财务读业务来源的语句条数不随单据多少变（modules/finance/server/events/source-scan.ts 和财务取数的 sources 一组）：补扫（有要补的、
// 没有要补的）、结账检查、月度台账，5 张和 50 张来源发出的语句一样多；没有要补的时候不读来源内容；共用的对照结果
// 不带出事务里没提交的改动；改一张以后接着对照（只对照改过的）语句完全一样、不读全量。只数语句，不比快慢。
// 全部是虚构数据，只用内存库。
import '../../flow/server/index.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Store } from '../../core/server/index.js';
import { catchUp } from '../server/events/catch-up.js';
import { FinanceClosing } from '../server/reports/closing.js';
import { FinanceEvents } from '../server/events/events.js';
import { FinanceMonthly } from '../server/reports/monthly.js';
import { fullScan, scanSources } from '../server/events/source-scan.js';
import { deliveryDoc, maker, newSettings, physical } from './finance-fixture.js';
import { quietLog } from './finance-catch-up-fixture.js';
import { businessBase } from '../../../tests/support/business-base-fixture.js';
import { businessChanges } from '../../../tests/support/business-changes-fixture.js';

/** 财务从 2026-01 启用，n 张 2026-01 的已确认送货单（还没同步） */
function books(n: number) {
  const s = new Store(':memory:');
  newSettings(s);
  for (let i = 1; i <= n; i++) physical(s, i, 'delivery', '2026-01-10', deliveryDoc(String(i)));
  return s;
}
const synced = (s: Store) => {
  const events = new FinanceEvents(s);
  while (events.sync(maker).remaining);
  return s;
};

/** 运行 run 时这个库准备的语句（每条 SQL 一次） */
function statementsOf(s: Store, run: () => unknown) {
  const seen: string[] = [],
    prepare = s.db.prepare.bind(s.db);
  s.db.prepare = (sql: string) => (seen.push(sql), prepare(sql));
  try {
    run();
    return seen;
  } finally {
    s.db.prepare = prepare;
  }
}
/** 读业务表（单据、库存流水）的语句 */
const business = (seen: string[]) => seen.filter((sql) => /\b(flow_documents|stock_movements)\b/.test(sql));
/** 统计各主人交出原文的查询。单据投影原文，盘点流水用 JSON 组装。 */
const documentTexts = (seen: string[]) => seen.filter((sql) =>
  /\bflow_documents\b/.test(sql) && /\bdocument\b/.test(sql));
const adjustmentTexts = (seen: string[]) => seen.filter((sql) =>
  /\bstock_movements\b/.test(sql) && /\bjson_object\s*\(/i.test(sql));
const content = (seen: string[]) => [...documentTexts(seen), ...adjustmentTexts(seen)];

/** 同一件事在 5 张和 50 张来源的库上各做一遍，回两边的语句 */
function bothSizes(prepare: (s: Store) => Store, run: (s: Store) => unknown) {
  return [5, 50].map((n) => {
    const s = prepare(books(n));
    try {
      return statementsOf(s, () => run(s));
    } finally {
      s.close();
    }
  });
}

test('补扫有要补的：判断要不要补、补一批，读业务表的语句条数不随单据多少变（对照一次、按批读一次原文）', () => {
  const [few, many] = bothSizes((s) => s, (s) => new FinanceEvents(s).pending(maker));
  assert.equal(few.length, many.length, '判断要不要补');
  assert.deepEqual(content(many), [], '判断要不要补不读内容');
  const [fewSync, manySync] = bothSizes((s) => s, (s) => new FinanceEvents(s).sync(maker));
  assert.equal(business(fewSync).length, business(manySync).length, '补一批');
  for (const statements of [fewSync, manySync]) {
    assert.equal(documentTexts(statements).length, 1, '一次读完单据原文');
    assert.equal(adjustmentTexts(statements).length, 0, '纯送货不取盘点原文');
  }
  const s = books(5);
  try {
    const plan = s.db
      .prepare('EXPLAIN QUERY PLAN ' + documentTexts(manySync)[0])
      .all('[]')
      .map((r) => String(r.detail));
    assert.ok(!plan.some((step) => /^(SCAN|SEARCH) f USING INDEX/.test(step)), '按编号找单据，不按种类把单据扫一遍：' + plan.join(' | '));
  } finally {
    s.close();
  }
});

test('混有送货单和盘点流水：各主人按批读一次原文，无变化再次补扫不读原文', () => {
  const s = books(5);
  try {
    const item = businessBase(maker, s).raw({ name: '虚构盘点纸板' });
    const changes = businessChanges(s, maker);
    for (const id of ['fict-count-1', 'fict-count-2']) {
      changes.backdatedMovement({
        id, item_id: item.id, action: 'adjust', delta_units: 1000, before_units: 0, after_units: 1000,
        source_kind: 'manual', date: '2026-01-10', notes: '虚构盘点', created_at: '2026-01-10T01:00:00Z',
      });
    }
    const events = new FinanceEvents(s);
    const mixed = statementsOf(s, () => assert.equal(events.sync(maker).processed, 7));
    const documents = documentTexts(mixed), adjustments = adjustmentTexts(mixed);
    assert.equal(documents.length, 1);
    assert.equal(adjustments.length, 1);
    assert.notEqual(documents[0], adjustments[0], '各主人独立读一批原文');
    assert.deepEqual(content(statementsOf(s, () => assert.equal(events.sync(maker).processed, 0))), []);
  } finally {
    s.close();
  }
});

test('补扫空批不读来源原文', () => {
  const s = books(0);
  try {
    const seen = statementsOf(s, () => assert.deepEqual(new FinanceEvents(s).sync(maker), { processed: 0, remaining: false }));
    assert.deepEqual(content(seen), []);
  } finally {
    s.close();
  }
});

test('对照结果共用：事务里算的不留下，事务回滚以后对照的是回滚后的库', () => {
  const s = synced(books(1));
  try {
    assert.equal(scanSources(s.db).unseen.length, 0, '事务外对照一次（记下）');
    s.db.exec('BEGIN');
    s.db.prepare('UPDATE fin_source_observations SET source_version=source_version+100').run();
    assert.equal(scanSources(s.db).unseen.length, 1, '事务里看得到没提交的改动');
    s.db.exec('ROLLBACK');
    assert.equal(scanSources(s.db).unseen.length, 0, '回滚了，观察记录又对得上');
  } finally {
    s.close();
  }
});

test('改一张单据后接着对照：5 张和 50 张来源的语句完全一样，不读全量的表头和观察记录', () => {
  const sources = (seen: string[]) => seen.filter((sql) => /\b(flow_documents|stock_movements|fin_source_observations)\b/.test(sql));
  const s = synced(books(5));
  const full = (() => {
    try {
      return sources(statementsOf(s, () => fullScan(s.db)));
    } finally {
      s.close();
    }
  })();
  assert.ok(full.length >= 2, '全量对照读了表头和观察记录');
  const changedOne = (store: Store) => {
    synced(store);
    assert.equal(scanSources(store.db).unseen.length, 0, '先对照一次记下');
    businessChanges(store, maker).reverse(1);
    return store;
  };
  const [few, many] = bothSizes(changedOne, (store) => assert.equal(scanSources(store.db).unseen.length, 1));
  assert.deepEqual(few, many);
  assert.deepEqual(sources(many).filter((sql) => full.includes(sql)), [], '没走全量对照');
});

test('补扫没有要补的：语句条数不随单据多少变，也不读来源内容', () => {
  const [few, many] = bothSizes(synced, (s) => catchUp(s, maker, quietLog));
  assert.equal(few.length, many.length);
  assert.deepEqual(content(few), []);
  assert.deepEqual(content(many), []);
});

test('结账检查、月度台账：都同步了和都还没同步，语句条数都不随单据多少变', () => {
  const reads = (s: Store) => {
    new FinanceClosing(s).check(maker, { period: '2026-01' });
    new FinanceMonthly(s).get(maker, { period: '2026-01' });
    new FinanceMonthly(s).detail(maker, { period: '2026-01', pageSize: 200 });
  };
  for (const [label, prepare] of [
    ['都同步了', synced],
    ['都还没同步', (s: Store) => s],
  ] as const) {
    const [few, many] = bothSizes(prepare, reads);
    assert.equal(few.length, many.length, label);
  }
});
