// 按送货确认收入的销售蓝票不出凭证，但累计开票也不能超过送货价税金额；部分红票要选对方科目
// （全部是虚构数据，只用内存库）
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Store } from '../../core/server/index.js';
import { FinanceInvoices } from '../server/cash/invoices.js';
import { FinanceInvoiceConfirm } from '../server/cash/invoice-confirm.js';
import { bill, booked, confirmBlue, confirmRed, deliveryDoc, maker, newSettings, obligation, physical } from './finance-fixture.js';

/** 按送货确认收入的送货单 100 元记账，返回应收往来编号 */
function delivered(s: Store) {
  newSettings(s);
  physical(s, 1, 'delivery', '2026-01-05', deliveryDoc('1'));
  booked(s, 1, 'delivery');
  return Number(obligation(s, 1, 'delivery').id);
}

const over = /累计开票超过送货价税金额/;

test('按送货确认收入：同一笔应收开过一张 100 元蓝票，再关联第二张蓝票被拦；整张红冲后能重开', () => {
  const s = new Store(':memory:');
  try {
    const id = delivered(s);
    const first = confirmBlue(s, { direction: 'sale', number: 'S-1', date: '2026-01-10' }, [{ obligationId: id, amount: 10000 }]);
    assert.equal(new FinanceInvoices(s).get(maker, first.id).invoice.voucher_id, null, '收入在送货时已入账，开票不出凭证');
    const invoices = new FinanceInvoices(s);
    const second = invoices.create(maker, bill('sale', 'S-2', { date: '2026-01-12' }));
    assert.throws(
      () => invoices.link(maker, second.id, { version: 1, requestId: 'link-S-2', links: [{ obligationId: id, amount: 10000 }] }),
      over,
    );
    // 第一张整张红冲后额度放出来，同一笔应收可以重开
    confirmRed(s, { direction: 'sale', number: 'R-1', date: '2026-01-15' }, first.id, 10000);
    const reissued = confirmBlue(s, { direction: 'sale', number: 'S-3', date: '2026-01-16' }, [{ obligationId: id, amount: 10000 }]);
    assert.equal(new FinanceInvoices(s).get(maker, reissued.id).invoice.status, 'normal');
  } finally {
    s.close();
  }
});

test('按送货确认收入：两张待确认蓝票都关联了同一笔应收，先确认的过、后确认的被拦', () => {
  const s = new Store(':memory:');
  try {
    const id = delivered(s);
    const invoices = new FinanceInvoices(s);
    const drafts = ['S-1', 'S-2'].map((number) => {
      const created = invoices.create(maker, bill('sale', number, { date: '2026-01-10', gross: 6000 }));
      invoices.link(maker, created.id, { version: 1, requestId: 'link-' + number, links: [{ obligationId: id, amount: 6000 }] });
      return created.id;
    });
    const confirm = new FinanceInvoiceConfirm(s);
    confirm.confirm(maker, drafts[0], { version: 2, requestId: 'confirm-S-1' });
    assert.throws(() => confirm.confirm(maker, drafts[1], { version: 2, requestId: 'confirm-S-2' }), over);
  } finally {
    s.close();
  }
});

test('按送货确认收入：部分红票（折让）不选对方科目被拦，选了冲收入的照常记账；整张红冲不用选', () => {
  const s = new Store(':memory:');
  try {
    const id = delivered(s);
    const wrong = confirmBlue(s, { direction: 'sale', number: 'S-1', date: '2026-01-10' }, [{ obligationId: id, amount: 10000 }]);
    const whole = confirmRed(s, { direction: 'sale', number: 'R-1', date: '2026-01-11' }, wrong.id, 10000);
    assert.equal(new FinanceInvoices(s).get(maker, whole.id).invoice.status, 'red', '开错整张红冲不用选');
    const blue = confirmBlue(s, { direction: 'sale', number: 'S-2', date: '2026-01-12' }, [{ obligationId: id, amount: 10000 }]);
    assert.throws(() => confirmRed(s, { direction: 'sale', number: 'R-2', date: '2026-01-13' }, blue.id, 2000), /部分红票要选对方科目/);
    const red = confirmRed(s, { direction: 'sale', number: 'R-3', date: '2026-01-13' }, blue.id, 2000, '5001');
    assert.notEqual(new FinanceInvoices(s).get(maker, red.id).invoice.voucher_id, null, '折让冲了收入');
  } finally {
    s.close();
  }
});
