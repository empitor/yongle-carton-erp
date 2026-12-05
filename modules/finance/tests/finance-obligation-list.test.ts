// 应收应付逐笔列表：截至哪天、税率写法、来源到货已撤销的认得出（全部是虚构数据，只用内存库）
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z } from 'zod';
import { Store } from '../../core/server/index.js';
import { FinanceParties } from '../server/parties/parties.js';
import { FinanceEvents } from '../server/events/events.js';
import { FinanceDepositsInterest } from '../server/parties/deposits-interest.js';
import { readFinanceTool } from '../server/assistant.js';
import { quietLog } from './finance-catch-up-fixture.js';
import { businessChanges } from '../../../tests/support/business-changes-fixture.js';
import {
  arrived,
  booked,
  deliveryDoc,
  maker,
  newSettings,
  obligation,
  physical,
  postDrafts,
  rawObligation,
} from './finance-fixture.js';

const list = (s: Store, query: Record<string, unknown>) =>
  new FinanceParties(s).obligations(maker, { kind: 'receivable', ...query }).rows;

test('逐笔按 date 只列这天及以前发生的往来，离到期天数按这天算；助手问应收带的 date 对逐笔也生效', () => {
  const s = new Store(':memory:');
  try {
    newSettings(s);
    const early = rawObligation(s, 1000, '2026-01-10'),
      late = rawObligation(s, 2000, '2026-03-10');
    s.db.prepare("UPDATE fin_obligations SET due_date='2026-03-10' WHERE id=?").run(early);
    const rows = list(s, { date: '2026-02-28' });
    assert.deepEqual(rows.map((r) => r.id), [early]);
    assert.equal(rows[0].days_to_due, 10, '2 月 28 日离 3 月 10 日到期还有 10 天');
    assert.deepEqual(list(s, {}).map((r) => r.id).sort(), [early, late].sort(), '不给 date 照旧列全部');
    const out = z
      .looseObject({ rows: z.array(z.looseObject({ id: z.number() })) })
      .parse(readFinanceTool(s, maker, 'finance.receivables', { date: '2026-02-28' }, quietLog));
    assert.deepEqual(out.rows.map((r) => r.id), [early]);
  } finally {
    s.close();
  }
});

test('逐笔带税率写法：明细税率 13% 的写“13%”，无税的写“无税”，没有来源单据的是 null', () => {
  const s = new Store(':memory:');
  try {
    newSettings(s);
    physical(s, 1, 'delivery', '2026-01-05', deliveryDoc('1', { line: { taxMode: '含税', taxRate: '13%' } }));
    physical(s, 2, 'delivery', '2026-01-06', deliveryDoc('1'));
    booked(s, 1, 'delivery');
    booked(s, 2, 'delivery');
    const manual = rawObligation(s, 500, '2026-01-07');
    const text = new Map(list(s, {}).map((r) => [r.id, r.tax_rate_text]));
    assert.equal(text.get(Number(obligation(s, 1, 'delivery').id)), '13%');
    assert.equal(text.get(Number(obligation(s, 2, 'delivery').id)), '无税');
    assert.equal(text.get(manual), null);
  } finally {
    s.close();
  }
});

test('来源事件快照读不出来：那笔的税率写法是 null，列表照常出', () => {
  const s = new Store(':memory:');
  try {
    newSettings(s);
    physical(s, 1, 'delivery', '2026-01-05', deliveryDoc('1', { line: { taxMode: '含税', taxRate: '13%' } }));
    physical(s, 2, 'delivery', '2026-01-06', deliveryDoc('1', { line: { taxMode: '含税', taxRate: '13%' } }));
    booked(s, 1, 'delivery');
    booked(s, 2, 'delivery');
    const broken = obligation(s, 1, 'delivery');
    s.db.prepare(`UPDATE fin_events SET snapshot='{"x":1}' WHERE id=?`).run(broken.event_id);
    const text = new Map(list(s, {}).map((r) => [r.id, r.tax_rate_text]));
    assert.equal(text.get(Number(broken.id)), null);
    assert.equal(text.get(Number(obligation(s, 2, 'delivery').id)), '13%');
  } finally {
    s.close();
  }
});

test('来源到货已撤销、还没红冲的应付：逐笔标出 source_lapsed，不能拿来转抵保证金', () => {
  const s = new Store(':memory:');
  try {
    newSettings(s, '2026-02');
    const id = arrived(s);
    const term = new FinanceDepositsInterest(s);
    const deposit = term.deposit(maker, {
      requestId: 'deposit',
      kind: 'paid',
      partyKind: 'supplier',
      partyId: 1,
      accountId: 1,
      date: '2026-02-06',
      amount: 1000,
      description: '虚构保证金',
    });
    postDrafts(s);
    businessChanges(s, maker).reverse(1);
    new FinanceEvents(s).sync(maker);
    const row = new FinanceParties(s).obligations(maker, { kind: 'payable' }).rows.find((r) => r.id === id);
    assert.equal(row?.source_lapsed, 1);
    assert.throws(
      () =>
        term.depositAction(maker, deposit.id, {
          requestId: 'apply',
          version: 1,
          kind: 'apply',
          date: '2026-02-10',
          obligationId: id,
          amount: 300,
          reason: '虚构转抵',
        }),
      /来源到货已撤销/,
    );
  } finally {
    s.close();
  }
});
