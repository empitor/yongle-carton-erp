// 批量补税率选“用往来单位默认税率”、有的单位没设默认：整批不补，点名是哪几家（全部是虚构数据，只用内存库）
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FinanceParties } from '../server/parties/parties.js';
import { FinanceEventHandling } from '../server/events/event-handling.js';
import { maker } from '../../../tests/finance/finance-fixture.js';
import { flowFinance } from '../../../tests/finance/finance-flow-fixture.js';

test('用默认税率批量补：客户、供应商都没设默认时整批不补并点名两家；客户设好后单补供应商那张，同样点名', async () => {
  const t = await flowFinance();
  try {
    const s = t.f.store;
    const parties = new FinanceParties(s);
    // 供应商的默认税率清掉（底子里设过未税 0），客户订单本来就没写税率
    const supplierTerms = parties.getTerms(maker, 'supplier', t.f.supplier.id);
    parties.saveTerms(maker, {
      kind: 'supplier', partyId: t.f.supplier.id, termDays: 0, taxRate: null, taxMode: null,
      version: Number(supplierTerms?.version), requestId: 'supplier-no-tax',
    });
    const sent = t.deliver('10', [t.f.order(100)]);
    const arrival = t.receive('100', '虚构供应商单号-默认');
    t.sync();
    const pending = [t.current(sent.id), t.current(arrival.id)];
    assert.deepEqual(pending.map((e) => e.status), ['info_pending', 'info_pending']);
    const handling = new FinanceEventHandling(s);
    const byDefault = (events: typeof pending, requestId: string) =>
      handling.resolveBatch(maker, {
        items: events.map((e) => ({ id: Number(e.id), version: Number(e.version) })),
        usePartyDefault: true,
        requestId,
      });
    const [customer, supplier] = pending.map((e) => String(e.party_name));
    assert.throws(
      () => byDefault(pending, 'both'),
      (error: Error) =>
        error.message === '这几家没设默认税率：' + customer + '、' + supplier + '。先到往来单位设好，或改选手填税率。',
    );
    assert.deepEqual([t.current(sent.id).status, t.current(arrival.id).status], ['info_pending', 'info_pending'], '一张都没补');
    parties.saveTerms(maker, {
      kind: 'customer', partyId: t.f.customer.id, termDays: 0, taxRate: '13', taxMode: '含税', requestId: 'customer-tax',
    });
    byDefault([t.current(sent.id)], 'customer');
    assert.notEqual(t.current(sent.id).status, 'info_pending', '设了默认的客户那张补上了');
    assert.throws(
      () => byDefault([t.current(arrival.id)], 'supplier'),
      (error: Error) => error.message === '这家没设默认税率：' + supplier + '。先到往来单位设好，或改选手填税率。',
    );
  } finally {
    t.f.store.close();
  }
});
