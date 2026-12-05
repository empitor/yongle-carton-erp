// 财务自己存的 JSON（账期约定、往来的账期快照、事件快照、记账模板）有一条结构对不上时：列表跳过那一条、
// 别的照常，下一个财务请求补扫时记进出错记录，写明是哪一条（core 的 storedData）。结账检查那一行照旧拦着。
// 全部是虚构数据，只用内存库；坏记录用 SQL 直接改出来
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Store, ProblemLog } from '../../core/server/index.js';
import { FinanceParties } from '../server/parties/parties.js';
import { FinanceDue } from '../server/parties/due.js';
import { FinanceAllocations } from '../server/cash/allocations.js';
import { FinanceTemplates } from '../server/base/template.js';
import { FinanceReports } from '../server/reports/reports.js';
import { FinanceInvoiceMatching } from '../server/cash/invoice-matching.js';
import { FinanceEvents } from '../server/events/events.js';
import { catchUp } from '../server/events/catch-up.js';
import { catchUpProblems } from './finance-catch-up-fixture.js';
import { arrived, booked, deliveryDoc, event, maker, newSettings, obligation, physical } from './finance-fixture.js';

/** 起一个启用了财务的内存库，跑 work，最后补扫一次把跳过的记进出错记录，交回记下的说法 */
function withStore(work: (s: Store) => void) {
  const s = new Store(':memory:'),
    problems = new ProblemLog();
  try {
    work(s);
    catchUp(s, maker, problems);
    return catchUpProblems(problems);
  } finally {
    s.close();
  }
}

/** 客户 1 的账期带一条现结优惠（10 天内付 2%），送一张 100 元的货记账，返回应收往来编号 */
function discountedReceivable(s: Store) {
  new FinanceParties(s).saveTerms(maker, {
    kind: 'customer',
    partyId: 1,
    termType: 'days',
    termDays: 30,
    options: { discounts: [{ type: 'days', days: 10, rate: '2' }] },
    requestId: 'terms',
  });
  physical(s, 1, 'delivery', '2026-01-20', deliveryDoc('1'));
  booked(s, 1, 'delivery');
  return Number(obligation(s, 1, 'delivery').id);
}
/** 往来的账期快照里现结优惠改成对不上的结构（还是一条，SQL 筛选照样选得到它；快照里的约定存的是 JSON 文字） */
const breakTermsSnapshot = (s: Store, id: number) =>
  s.db
    .prepare(`UPDATE fin_obligations SET terms_snapshot=json_set(terms_snapshot,'$.options',
        json_set(json_extract(terms_snapshot,'$.options'),'$.discounts',json('[{"x":1}]'))) WHERE id=?`)
    .run(id);

test('账期列表：一个单位的约定读不出来，列表跳过它、别的照常，出错记录写明是哪个单位', () => {
  const logged = withStore((s) => {
    newSettings(s);
    const parties = new FinanceParties(s);
    parties.saveTerms(maker, { kind: 'customer', partyId: 1, termType: 'days', termDays: 30, requestId: 'c' });
    parties.saveTerms(maker, { kind: 'supplier', partyId: 1, termType: 'days', termDays: 60, requestId: 's' });
    s.db.prepare(`UPDATE fin_party_terms SET options='[]' WHERE kind='customer'`).run();
    const listed = parties.terms(maker, {});
    assert.deepEqual(listed.rows.map((r) => r.kind), ['supplier']);
  });
  assert.equal(logged.length, 1);
  assert.match(logged[0], /虚构客户（编号 1）的账期约定读不出来/);
});

test('账期列表：读不出来的那条不算进总条数，翻页不少一条；第一次碰上和以后再打开一样', () => {
  const logged = withStore((s) => {
    newSettings(s);
    const parties = new FinanceParties(s);
    parties.saveTerms(maker, { kind: 'customer', partyId: 1, termType: 'days', termDays: 30, requestId: 'c' });
    parties.saveTerms(maker, { kind: 'supplier', partyId: 1, termType: 'days', termDays: 60, requestId: 's' });
    s.db.prepare(`UPDATE fin_party_terms SET options='[]' WHERE kind='customer'`).run();
    for (const time of ['第一次', '再打开']) {
      const page = parties.terms(maker, { page: 1, pageSize: 1 });
      assert.deepEqual(
        { rows: page.rows.map((r) => r.kind), filteredRecords: page.filteredRecords },
        { rows: ['supplier'], filteredRecords: 1 },
        time,
      );
      assert.equal(parties.terms(maker, { page: 2, pageSize: 1 }).page, 1, time + '：没有第二页');
    }
    // 在库里改好以后又算进来（还没记进出错记录就改好了，不再记）
    s.db.prepare(`UPDATE fin_party_terms SET options='{}' WHERE kind='customer'`).run();
    assert.equal(parties.terms(maker, { page: 1, pageSize: 1 }).filteredRecords, 2);
  });
  assert.deepEqual(logged, []);
});

test('现结优惠和收付款自动分配：往来的账期快照读不出来，优惠列表跳过它，自动分配照分、只是不给优惠', () => {
  const logged = withStore((s) => {
    const cash = newSettings(s);
    const key = discountedReceivable(s);
    breakTermsSnapshot(s, key);
    assert.equal(new FinanceDue(s).discounts(maker, { date: '2026-01-25' }).filteredRecords, 0);
    const draft = cash.saveCash(maker, {
      requestId: 'receipt',
      kind: 'receipt',
      accountId: 1,
      partyId: 1,
      date: '2026-01-25',
      amount: 10000,
      method: '银行',
      description: '虚构收款',
    });
    const [suggested] = new FinanceAllocations(s).suggest(maker, draft.id, {}).allocations;
    assert.equal(suggested.obligationId, key);
    assert.equal(suggested.offer, null);
  });
  assert.equal(logged.length, 1, '同一条记录只记一次');
  assert.match(logged[0], /往来 \d+ 的账期快照读不出来/);
});

test('记账模板列表：一个模板的科目对照读不出来，列表跳过它，出错记录写明是哪个模板', () => {
  const logged = withStore((s) => {
    newSettings(s);
    s.db.prepare(`UPDATE fin_templates SET mapping='{"income":"不是科目"}' WHERE name='interest'`).run();
    const names = new FinanceTemplates(s).list(maker).map((t) => t.name);
    assert.ok(!names.includes('interest'));
    assert.ok(names.includes('delivery.confirmed'));
  });
  assert.equal(logged.length, 1);
  assert.match(logged[0], /记账模板 interest 的科目对照读不出来/);
});

test('三单匹配：到货事件的快照读不出来，那笔应付照常列出、到货数量当没有', () => {
  const logged = withStore((s) => {
    newSettings(s);
    const key = arrived(s);
    const e = event(s, 1, 'arrival');
    s.db.prepare(`UPDATE fin_events SET snapshot=json_set(snapshot,'$.doc.lines','"坏"') WHERE id=?`).run(e.id);
    const [row] = new FinanceInvoiceMatching(s).list(maker, { kind: 'payable' }).rows;
    assert.equal(row.id, key);
    assert.deepEqual(row.matching.stockedQty, {});
  });
  assert.equal(logged.length, 1);
  assert.match(logged[0], /财务事件 \d+ 的单据快照读不出来/);
});

test('结账前检查：卡着的事件快照读不出来，那一行照旧拦着、缺什么先空着，出错记录里有它', () => {
  const logged = withStore((s) => {
    newSettings(s);
    physical(s, 1, 'delivery', '2026-01-20', deliveryDoc('1', { taxed: false }));
    new FinanceEvents(s).sync(maker);
    const e = event(s, 1, 'delivery');
    assert.equal(e.status, 'info_pending');
    s.db.prepare(`UPDATE fin_events SET snapshot=json_set(snapshot,'$.missing','"坏"') WHERE id=?`).run(e.id);
    const ready = new FinanceReports(s).readiness(maker, { period: '2026-01' });
    assert.equal(ready.ready, false);
    assert.deepEqual(
      ready.rows.map((r) => [r.id, r.missing]),
      [[e.id, []]],
    );
  });
  assert.equal(logged.length, 1);
  assert.match(logged[0], /财务事件 \d+ 的单据快照读不出来/);
});
