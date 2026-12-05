// 启用期初里的存货科目（原材料、库存商品）和启用月成本计算填的存货期初对不对得上：只提示、不拦结账（虚构数据、内存库）
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { Store } from '../../core/server/index.js';
import { OperationsService } from '../../operations/server/index.js';
import { FlowService } from '../../flow/server/index.js';
import { FinanceSettings } from '../server/base/settings.js';
import { FinanceCosting } from '../server/costing/costing.js';
import { FinanceClosing } from '../server/reports/closing.js';
import { stockOpeningCheck } from '../server/costing/costing-opening-check.js';
import { maker } from './finance-fixture.js';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  StockOpeningAdvice,
  StockOpeningRows,
  openingInputLines,
  openingInputTotal,
  openingTotalsByKind,
  stockOpeningValue,
  stockOpeningWarns,
} from '../web/stock-opening.js';

/**
 * 启用前已有 10 张虚构纸板，财务从 2026-02 启用，期初存货填在 code 上 ledger 分（对实收资本）；
 * sub 给了就先建这个 1403 的下级科目。cost(amount) 算启用月成本，纸板期初填 amount 分。
 */
function started(ledger: number, code = '1403', sub?: string) {
  const s = new Store(':memory:');
  const ops = new OperationsService(s),
    flow = new FlowService(s);
  const item = ops.saveItem({ name: '虚构纸板', kind: 'raw', unit: '张', length: 1000, width: 800, dimensionUnit: 'mm' }, maker);
  flow.ops.move(
    item.id,
    { action: 'in', quantity: '10', date: '2026-01-20', notes: '虚构手工入库', expectedVersion: item.version, acknowledged: true, requestId: randomUUID() },
    maker,
  );
  const settings = new FinanceSettings(s);
  if (sub)
    settings.saveAccount(maker, {
      account: { code: sub, name: '虚构瓦楞原纸', category: 'asset', direction: 'debit' },
      requestId: 'sub-account',
    });
  settings.enable(maker, {
    period: '2026-02',
    taxpayer: 'general',
    version: 1,
    requestId: 'enable',
    rows: [
      { accountCode: code, debit: ledger, credit: 0, yearDebit: 0, yearCredit: 0 },
      { accountCode: '3001', debit: 0, credit: ledger, yearDebit: 0, yearCredit: 0 },
    ],
  });
  const cost = (amount: number) =>
    new FinanceCosting(s).run(maker, {
      period: '2026-02',
      requestId: randomUUID(),
      opening: [{ stockId: item.id, unit: '张', quantity: 10000, amount }],
    });
  const step = (period = '2026-02') => new FinanceClosing(s).check(maker, { period }).steps.find((x) => x.key === 'stockOpening');
  return { s, cost, step };
}

const row = (kind: string, account: string, name: string, ledger: number, costing: number | null) => ({
  kind,
  account,
  name,
  ledger,
  costing,
  difference: costing === null ? null : ledger - costing,
});

test('启用时原材料 1403 填 1000 元、启用月成本填 900 元：结账清单列出差 100 元，只提醒、不卡结账', () => {
  const t = started(100000);
  try {
    t.cost(90000);
    const check = stockOpeningCheck(t.s);
    assert.equal(check.state, 'checked');
    assert.deepEqual(check.rows, [row('raw', '1403', '原材料', 100000, 90000), row('finished', '1405', '库存商品', 0, 0)]);
    const step = t.step();
    assert.ok(step, '启用月的结账清单有存货期初这一步');
    assert.equal(step.ok, false);
    assert.equal(step.blocking, false, '只提醒，结账不受它影响');
    assert.equal(t.step('2026-03'), undefined, '启用月以后的结账清单不再列');
    assert.equal(check.startClosed, false, '启用月还没结账');
  } finally {
    t.s.close();
  }
});

test('启用月结账以后 startClosed 为真：差额照样列出，设置页据此只列数、不标黄（之后用调整凭证改过总账也一样）', () => {
  const t = started(100000);
  try {
    t.cost(90000);
    t.s.db.prepare("INSERT INTO fin_periods(period,status) VALUES('2026-02','closed') ON CONFLICT(period) DO UPDATE SET status='closed'").run();
    const check = stockOpeningCheck(t.s);
    assert.equal(check.startClosed, true);
    assert.equal(check.rows[0].difference, 10000, '差额照样给');
  } finally {
    t.s.close();
  }
});

test('启用月还没算成本：等算成本，不报差额，结账清单这一步算过', () => {
  const t = started(100000);
  try {
    const check = stockOpeningCheck(t.s);
    assert.equal(check.state, 'waiting_costing');
    assert.deepEqual(check.rows, [row('raw', '1403', '原材料', 100000, null), row('finished', '1405', '库存商品', 0, null)]);
    assert.equal(t.step()?.ok, true);
  } finally {
    t.s.close();
  }
});

test('期初填在原材料的下级科目 140301 上，也算进原材料 1403；两边一致就算过', () => {
  const t = started(90000, '140301', '140301');
  try {
    t.cost(90000);
    const check = stockOpeningCheck(t.s);
    assert.deepEqual(check.rows[0], row('raw', '1403', '原材料', 90000, 90000));
    assert.equal(t.step()?.ok, true);
  } finally {
    t.s.close();
  }
});

test('页面上的说法：两边和差额；没算成本只写总账；计算成本窗口里有一格没填或填错，合计算不出来', () => {
  assert.equal(stockOpeningValue(row('raw', '1403', '原材料', 100000, 90000)), '总账期初 1,000.00，成本期初 900.00，差 100.00');
  assert.equal(stockOpeningValue(row('raw', '1403', '原材料', 0, 0)), '总账期初 0.00，成本期初 0.00，一致');
  assert.equal(stockOpeningValue(row('raw', '1403', '原材料', 100000, null)), '总账期初 1,000.00，启用月成本还没算');
  assert.equal(openingInputTotal(['900', '1,000.5']), 190050);
  assert.equal(openingInputTotal(['900', undefined]), null);
  assert.equal(openingInputTotal(['900', '9.999']), null);
});

test('计算成本窗口按原材料、库存商品分开比：一类一句，只有差的那类写差额；这一类没有库存品时这里记 0', () => {
  const opening = [
    { stockId: 1, kind: 'raw' },
    { stockId: 2, kind: 'raw' },
  ];
  const totals = openingTotalsByKind(opening, { s1: '600', s2: '400' });
  assert.deepEqual(totals, { raw: 100000 });
  const rows = [row('raw', '1403', '原材料', 100000, null), row('finished', '1405', '库存商品', 50000, null)];
  assert.deepEqual(openingInputLines(rows, totals), [
    { account: '1403', differs: false, text: '原材料（1403）总账期初 1,000.00，这里 1,000.00' },
    { account: '1405', differs: true, text: '库存商品（1405）总账期初 500.00，这里 0.00，差 500.00' },
  ]);
  const half = openingInputLines(rows, openingTotalsByKind(opening, { s1: '600' }));
  assert.equal(half[0].text, '原材料（1403）总账期初 1,000.00，这里 —（还有没填或填得不对的）');
  assert.equal(half[0].differs, false, '没填完不算差额');
});

test('启用月结账以后只列两边的数、不标黄提醒；没结账时有差额才提醒', () => {
  const rows = [row('raw', '1403', '原材料', 100000, 90000), row('finished', '1405', '库存商品', 0, 0)];
  const open = { state: 'checked' as const, rows, startClosed: false };
  const closed = { ...open, startClosed: true };
  assert.equal(stockOpeningWarns(open), true);
  assert.equal(stockOpeningWarns(closed), false);
  assert.equal(stockOpeningWarns({ ...open, rows: [row('raw', '1403', '原材料', 0, 0)] }), false);
  const listed = renderToStaticMarkup(h(StockOpeningRows, { check: closed, canRedo: true }));
  assert.match(listed, /差 100.00/, '数照样列');
  assert.doesNotMatch(listed, /不强制/, '不再给怎么办');
  assert.match(renderToStaticMarkup(h(StockOpeningRows, { check: open, canRedo: true })), /不强制/);
  const advice = renderToStaticMarkup(h(StockOpeningAdvice, { canRedo: false }));
  assert.match(advice, /启用月结账以后只列数、不再提醒/);
  assert.doesNotMatch(advice, /调整后差额还会显示/);
});

test('还没启用财务：不比', () => {
  const s = new Store(':memory:');
  try {
    assert.deepEqual(stockOpeningCheck(s), { state: 'not_enabled', rows: [], startClosed: false });
  } finally {
    s.close();
  }
});
