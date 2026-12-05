// 冲销完工单时分摊进那批的人工和制造费用：同月冲销的那批不参加分摊，跨月冲销的转主营业务成本，生产成本—直接材料不挂余额
// （全部是虚构数据，只用内存库）。不带费用的冲销见 finance-costing-reversal.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FinanceLedger } from '../server/ledger/ledger.js';
import { entry } from '../server/base/query.js';
import { maker, fixture } from '../../../tests/finance/finance-costing-fixture.js';

/** 记一笔已记账的直接人工 cents 分（借生产成本—直接人工，贷应付职工薪酬） */
function labour(f: ReturnType<typeof fixture>, date: string, cents: number) {
  new FinanceLedger(f.s).create(maker, {
    requestId: 'labour-' + date,
    date,
    description: '虚构直接人工',
    entries: [entry('400102', cents, 0), entry('2211', 0, cents)],
  });
  f.postDrafts();
}

test('上月生产（当月记了 300 元直接人工）本月冲销：分进去的 300 元转主营业务成本，生产成本—直接材料为 0，库存商品为 0', () => {
  const f = fixture();
  try {
    const item = f.raw();
    f.receive(item);
    const made = f.produce(item, '2026-02-08', '5');
    labour(f, '2026-02-10', 30000);
    f.cost('2026-02');
    assert.deepEqual([f.row('2026-02', f.finished.id).endQty, f.row('2026-02', f.finished.id).endCents], [5000, 35000]);
    f.reverse(made, '2026-03-05');
    f.cost('2026-03');
    assert.deepEqual(f.costRow('2026-03', f.finished.id), [-5000, -35000, 0, 0, 0, 0], '成本表照旧按原完工成本冲减');
    assert.equal(f.gl('1403', '2026-03'), 10000);
    assert.equal(f.gl('1405', '2026-03'), 0);
    assert.equal(f.gl('400101', '2026-03'), 0, '只冲回领料那部分');
    assert.equal(f.gl('5401', '2026-03'), 30000, '分进去的费用转主营业务成本');
    const [residual] = f.details('2026-03').residuals;
    assert.equal(residual.cents, 30000);
    assert.match(residual.reason, /冲销以前月份的完工单.+人工和制造费用.+没退回的领料/);
  } finally {
    f.s.close();
  }
});

test('同月两批完工、冲销其中一批：费用全分给另一批，生产成本—直接材料为 0', () => {
  const f = fixture();
  try {
    const item = f.raw();
    f.receive(item);
    const first = f.produce(item, '2026-02-08', '5');
    f.produce(item, '2026-02-09', '3');
    labour(f, '2026-02-10', 30000);
    f.reverse(first, '2026-02-20');
    f.cost('2026-02');
    assert.deepEqual([f.row('2026-02', f.finished.id).endQty, f.row('2026-02', f.finished.id).endCents], [3000, 33000]);
    assert.equal(f.gl('1405', '2026-02'), 33000);
    assert.equal(f.gl('400101', '2026-02'), 0);
    assert.equal(f.gl('5401', '2026-02'), 0);
  } finally {
    f.s.close();
  }
});

test('本月唯一一批完工本月又冲销、本月记了 300 元直接人工：费用照旧分给这批，冲销时转主营业务成本，不拦', () => {
  const f = fixture();
  try {
    const item = f.raw();
    f.receive(item);
    const made = f.produce(item, '2026-02-08', '5');
    labour(f, '2026-02-10', 30000);
    f.reverse(made, '2026-02-20');
    f.cost('2026-02');
    assert.deepEqual([f.row('2026-02', f.finished.id).endQty, f.row('2026-02', f.finished.id).endCents], [0, 0]);
    assert.equal(f.gl('1405', '2026-02'), 0);
    assert.equal(f.gl('400101', '2026-02'), 0);
    assert.equal(f.gl('400102', '2026-02'), 0);
    assert.equal(f.gl('5401', '2026-02'), 30000);
    const [residual] = f.details('2026-02').residuals;
    assert.equal(residual.cents, 30000);
    assert.match(residual.reason, /本月完工又本月冲销.+人工和制造费用/);
  } finally {
    f.s.close();
  }
});

test('本月没有完工、记了直接人工：照旧提示缺少完工分摊基数', () => {
  const f = fixture();
  try {
    f.receive(f.raw());
    labour(f, '2026-02-10', 30000);
    assert.throws(() => f.cost('2026-02'), /缺少完工分摊基数/);
  } finally {
    f.s.close();
  }
});
