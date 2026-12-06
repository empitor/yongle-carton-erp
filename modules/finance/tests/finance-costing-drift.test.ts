// 跨期数量差异：已结账月份的流水被改、被删以后，下个月期初结存和上月月末数量对不上。上月已结账的按上月均价记差异、
// 对方科目待处理财产损溢 1901，记进执行明细 drifts；上月没结账的照旧提示先重做上月（虚构数据、内存库）
import { operationsForFlow, OperationsService } from '../../operations/server/index.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { FlowService } from '../../flow/server/index.js';
import { movementRows } from '../../operations/tests/stock-changes-fixture.js';
import { FinanceEvents } from '../server/events/events.js';
import { maker, fixture } from '../../../tests/finance/finance-costing-fixture.js';
import { businessChanges } from '../../../tests/support/business-changes-fixture.js';
import { partlyInvoicedUndone } from './finance-costing-invoiced-fixture.js';

/** 2 月到货 10 张、每张 10 元，2 月 20 日盘点成 4 张，算完 2 月成本；closed 为真时 2 月结账。返回改盘点数量的函数 */
function countedFeb(f: ReturnType<typeof fixture>, item: ReturnType<ReturnType<typeof fixture>['raw']>, closed: boolean) {
  f.receive(item);
  const flow = new FlowService(f.s);
  const version = operationsForFlow.stock(flow.store).items(true, item.id)[0].version;
  const counted = new OperationsService(flow.store).move(
    item.id,
    { action: 'adjust', quantity: '4', date: '2026-02-20', notes: '虚构盘点', expectedVersion: version, acknowledged: true, requestId: randomUUID() },
    maker,
  ).movementId;
  new FinanceEvents(f.s).sync(maker);
  f.cost('2026-02');
  assert.deepEqual([f.row('2026-02', item.id).endQty, f.row('2026-02', item.id).endCents], [4000, 4000]);
  if (closed)
    f.s.db.prepare("INSERT INTO fin_periods(period,status) VALUES('2026-02','closed') ON CONFLICT(period) DO UPDATE SET status='closed'").run();
  return (delta: number) => businessChanges(f.s, maker).reviseMovement(counted, { delta_units: delta });
}

test('上月已结账、盘点少盘了（期初多 4 张）：按上月均价 10 元入库 40 元，对方科目 1901，记进 drifts', () => {
  const f = fixture();
  try {
    const item = f.raw();
    countedFeb(f, item, true)(-2000);
    f.cost('2026-03');
    assert.deepEqual(f.costRow('2026-03', item.id), [4000, 4000, 0, 0, 8000, 8000], '期初接上月月末，差异算进入库');
    assert.deepEqual(f.details('2026-03').drifts, [{ stockId: item.id, qty: 4000, cents: 4000 }]);
    assert.equal(f.gl('1403', '2026-03'), 8000, '原材料总账和成本表一致');
    assert.equal(f.gl('1901', '2026-03') - f.gl('1901', '2026-02'), -4000, '待处理财产损溢贷 40 元');
  } finally {
    f.s.close();
  }
});

test('上月已结账、期初少 2 张：按上月均价冲减 20 元，借 1901', () => {
  const f = fixture();
  try {
    const item = f.raw();
    countedFeb(f, item, true)(-8000);
    f.cost('2026-03');
    assert.deepEqual(f.costRow('2026-03', item.id), [-2000, -2000, 0, 0, 2000, 2000]);
    assert.deepEqual(f.details('2026-03').drifts, [{ stockId: item.id, qty: -2000, cents: -2000 }]);
    assert.equal(f.gl('1403', '2026-03'), 2000);
    assert.equal(f.gl('1901', '2026-03') - f.gl('1901', '2026-02'), 2000);
  } finally {
    f.s.close();
  }
});

test('上月没结账：照旧提示先重做上月；老的执行明细没有 drifts 读成空数组', () => {
  const f = fixture();
  try {
    const item = f.raw();
    countedFeb(f, item, false)(-2000);
    assert.throws(() => f.cost('2026-03'), /请先重做 2026-02 的成本计算/);
    f.s.db.prepare("UPDATE fin_period_jobs SET details=json_remove(details,'$.drifts') WHERE kind='costing' AND period='2026-02'").run();
    assert.deepEqual(f.details('2026-02').drifts, []);
  } finally {
    f.s.close();
  }
});

test('上月已结账、这种料的流水全被删了：这个月照样列出，期初接上月月末，差异 -10 张、-100 元借 1901', () => {
  const f = fixture();
  try {
    const item = f.raw();
    f.receive(item);
    f.cost('2026-02');
    f.s.db.prepare("INSERT INTO fin_periods(period,status) VALUES('2026-02','closed') ON CONFLICT(period) DO UPDATE SET status='closed'").run();
    const ids = movementRows(f.s, { itemId: item.id }).map((m) => m.id);
    businessChanges(f.s, maker).removeMovements(ids);
    f.cost('2026-03');
    assert.deepEqual(f.costRow('2026-03', item.id), [-10000, -10000, 0, 0, 0, 0]);
    assert.deepEqual(f.details('2026-03').drifts, [{ stockId: item.id, qty: -10000, cents: -10000 }]);
    assert.equal(f.gl('1403', '2026-03'), 0);
    assert.equal(f.gl('1901', '2026-03') - f.gl('1901', '2026-02'), 10000);
  } finally {
    f.s.close();
  }
});

test('数量 0、还挂着等红票金额的料（到过票后撤销的到货），上月已结账后流水全被删了：这个月照样列出，金额照旧留着等红票', () => {
  const f = fixture();
  try {
    const { item } = partlyInvoicedUndone(f);
    f.cost('2026-03');
    assert.deepEqual([f.row('2026-03', item.id).endQty, f.row('2026-03', item.id).endCents], [0, 6600]);
    f.s.db
      .prepare("INSERT INTO fin_periods(period,status) VALUES('2026-02','closed'),('2026-03','closed') ON CONFLICT(period) DO UPDATE SET status='closed'")
      .run();
    const ids = movementRows(f.s, { itemId: item.id }).map((m) => m.id);
    businessChanges(f.s, maker).removeMovements(ids);
    f.cost('2026-04');
    assert.deepEqual([f.row('2026-04', item.id).endQty, f.row('2026-04', item.id).endCents], [0, 6600]);
    assert.equal(f.gl('1403', '2026-04'), 6600, '成本表和总账 1403 一致');
  } finally {
    f.s.close();
  }
});
