// 系统体检的库存和账面价值对比（inventoryBookCheck）：成本表和流水数量、成本表和总账存货科目金额、怪数（虚构数据、内存库）
import { operationsForFlow, OperationsService } from '../../operations/server/index.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { FlowService } from '../../flow/server/index.js';
import { movementRows } from '../../operations/tests/stock-changes-fixture.js';
import { FinanceEvents } from '../server/events/events.js';
import { inventoryBookCheck } from '../server/costing/costing-book-check.js';
import { maker, fixture } from '../../../tests/finance/finance-costing-fixture.js';
import { businessChanges } from '../../../tests/support/business-changes-fixture.js';
import { event } from '../../../tests/finance/finance-fixture.js';
import { FinanceRedWaiver } from '../server/events/red-waiver.js';
import { partlyInvoicedUndone } from './finance-costing-invoiced-fixture.js';

const totals = (f: ReturnType<typeof fixture>) => {
  const r = inventoryBookCheck(f.s);
  return [r.bookQuantity.length, r.bookValue.length, r.bookOddities.length, r.bookUnfinished.length];
};

test('还没算过成本什么都不报；算完对得上不报；之后才记账的到票调差算作解释过的，没记账的先不比金额', () => {
  const f = fixture();
  try {
    const item = f.raw();
    const { payable } = f.receive(item);
    assert.deepEqual(totals(f), [0, 0, 0, 0], '还没算过成本');
    f.cost('2026-02');
    assert.deepEqual(totals(f), [0, 0, 0, 0], '算完对得上');
    f.blue('BLUE', '2026-02-20', [[payable, 11000]]);
    const unfinished = inventoryBookCheck(f.s);
    assert.deepEqual([unfinished.bookValue.length, unfinished.bookUnfinished.length], [0, 1], '到票凭证没记账，金额先不比');
    assert.match(unfinished.bookUnfinished[0], /2026-02 月及以前还有 \d+ 张没记账的凭证记了存货科目/);
    f.postDrafts();
    assert.deepEqual(totals(f), [0, 0, 0, 0], '算完成本以后才记账的到票调差下个月计入，不算差额');
    f.s.db
      .prepare("UPDATE fin_period_jobs SET details=json_set(details,'$.rows[0].endCents',9000) WHERE kind='costing' AND period='2026-02'")
      .run();
    const value = inventoryBookCheck(f.s).bookValue;
    assert.equal(value.length, 1, '成本表和总账差了要报');
    assert.match(value[0], /^原材料（1403）：总账 2026-02 月末 110\.00 元，成本表 90\.00 元，差 20\.00 元（其中 10\.00 元是/);
  } finally {
    f.s.close();
  }
});

test('算完成本以后改了当月流水数量：报数量对不上，要重做那个月的成本', () => {
  const f = fixture();
  try {
    const item = f.raw();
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
    assert.deepEqual(totals(f), [0, 0, 0, 0], '算完对得上');
    businessChanges(f.s, maker).reviseMovement(counted, { delta_units: -2000 });
    const quantity = inventoryBookCheck(f.s).bookQuantity;
    assert.equal(quantity.length, 1);
    assert.match(quantity[0], new RegExp('^' + item.name + '：成本表 2026-02 月末 .+，按流水算是 8 张.+要重做 2026-02 的成本'));
  } finally {
    f.s.close();
  }
});

test('数量为 0 还有金额的库存品列为怪数', () => {
  const f = fixture();
  try {
    const item = f.raw();
    f.receive(item);
    f.cost('2026-02');
    f.s.db
      .prepare("UPDATE fin_period_jobs SET details=json_set(details,'$.rows[0].endQty',0) WHERE kind='costing' AND period='2026-02'")
      .run();
    const odd = inventoryBookCheck(f.s).bookOddities;
    assert.equal(odd.length, 1);
    assert.match(odd[0], /月末数量为 0 还有 100\.00 元/);
  } finally {
    f.s.close();
  }
});

test('上月已结账时数量对不上：说下个月按跨期差异记，不叫重做', () => {
  const f = fixture();
  try {
    const item = f.raw();
    f.receive(item);
    f.cost('2026-02');
    f.s.db.prepare("INSERT INTO fin_periods(period,status) VALUES('2026-02','closed') ON CONFLICT(period) DO UPDATE SET status='closed'").run();
    const ids = movementRows(f.s, { itemId: item.id }).map((m) => m.id);
    businessChanges(f.s, maker).removeMovements(ids);
    const quantity = inventoryBookCheck(f.s).bookQuantity;
    assert.equal(quantity.length, 1);
    assert.match(quantity[0], /2026-02 已结账，下个月算成本时按跨期差异记进待处理财产损溢/);
    assert.doesNotMatch(quantity[0], /重做/);
  } finally {
    f.s.close();
  }
});

test('成本计算明细读不出来：不让体检失败，原因放进 bookUnfinished，数量和怪数按成本表照常比', () => {
  const f = fixture();
  try {
    const item = f.raw();
    f.receive(item);
    f.cost('2026-02');
    f.s.db.prepare("UPDATE fin_period_jobs SET details='{\"bad\":1}' WHERE kind='costing' AND period='2026-02'").run();
    const r = inventoryBookCheck(f.s);
    assert.deepEqual([r.bookQuantity.length, r.bookValue.length, r.bookOddities.length, r.bookUnfinished.length], [0, 0, 0, 1]);
    assert.match(r.bookUnfinished[0], /2026-02 的成本计算明细读不出来/);
  } finally {
    f.s.close();
  }
});

test('转了成本以后整张红票在算完成本以后才记账：总账 1403 少的那笔是下个月转回的，不算差额', () => {
  const f = fixture();
  try {
    const { received, blue } = partlyInvoicedUndone(f);
    f.cost('2026-03');
    const waiver = new FinanceRedWaiver(f.s);
    const eventId = event(f.s, received.id, 'arrival').id;
    waiver.confirm(maker, eventId, { requestId: randomUUID(), date: '2026-04-02', digest: waiver.preview(maker, eventId).digest });
    f.postDrafts();
    f.cost('2026-04');
    f.red('RED', '2026-04-20', blue.id, -6600);
    f.postDrafts();
    assert.equal(f.gl('1403', '2026-04'), -6600);
    assert.deepEqual(totals(f), [0, 0, 0, 0]);
  } finally {
    f.s.close();
  }
});
