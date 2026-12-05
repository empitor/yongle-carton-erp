// 已撤销、被更正替代的到货：开票对比不列，名下的往来不能再关联、确认发票（全部是虚构数据，只用内存库）
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FinanceInvoices } from '../server/cash/invoices.js';
import { FinanceInvoiceConfirm } from '../server/cash/invoice-confirm.js';
import { FinanceInvoiceMatching } from '../server/cash/invoice-matching.js';
import { FinanceEvents } from '../server/events/events.js';
import { bill } from '../../../tests/finance/finance-fixture.js';
import { maker, fixture } from '../../../tests/finance/finance-costing-fixture.js';

test('开票对比不列已撤销、被更正替代的到货（还没红冲的也不列），有效的照列', () => {
  const f = fixture();
  try {
    const kept = f.receive(f.raw(), '2026-02-05'),
      reversed = f.receive(f.raw(), '2026-02-06'),
      replaced = f.receive(f.raw(), '2026-02-07');
    f.reverse(reversed.received, '2026-03-03');
    f.correctArrival(replaced.received.id, '6', '2026-03-03');
    new FinanceEvents(f.s).sync(maker);
    const listed = () => new FinanceInvoiceMatching(f.s).list(maker, { kind: 'payable' }).rows.map((r) => r.id);
    assert.deepEqual(listed(), [kept.payable], '撤销、被替代的原单不列；替代单要红冲重做后才有往来');
  } finally {
    f.s.close();
  }
});

test('已撤销、被更正替代的到货名下的往来不能再关联发票：关联被拒并说出单号，撤销前关联好的待确认发票确认时说先去掉关联', () => {
  const f = fixture();
  try {
    const invoices = new FinanceInvoices(f.s);
    const reversed = f.receive(f.raw(), '2026-02-05'),
      replaced = f.receive(f.raw(), '2026-02-06');
    const early = invoices.create(maker, bill('purchase', 'EARLY', { date: '2026-02-20', gross: 10000 }));
    invoices.link(maker, early.id, { version: 1, requestId: 'link-early', links: [{ obligationId: reversed.payable, amount: 10000 }] });
    f.reverse(reversed.received, '2026-03-03');
    f.correctArrival(replaced.received.id, '6', '2026-03-03');
    f.redReverse('2026-03-03');
    for (const { received, payable } of [reversed, replaced]) {
      const late = invoices.create(maker, bill('purchase', 'LATE-' + payable, { date: '2026-03-05', gross: 10000 }));
      const link = { version: 1, requestId: 'link-late-' + payable, links: [{ obligationId: payable, amount: 10000 }] };
      assert.throws(() => invoices.link(maker, late.id, link), {
        message: '到货 ' + received.number + ' 已撤销或被更正替代，不能再关联发票。',
      });
    }
    assert.throws(() => new FinanceInvoiceConfirm(f.s).confirm(maker, early.id, { version: 2, requestId: 'confirm-early' }), {
      message: '到货 ' + reversed.received.number + ' 已撤销或被更正替代，请先在这张发票上去掉对它的关联。',
    });
  } finally {
    f.s.close();
  }
});
