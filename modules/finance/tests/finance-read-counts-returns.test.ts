// 财务挑要记的采购退货和到票后退货补扫：语句条数不随退货多少变。全部是虚构数据，只用内存库。
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { count } from '../../core/server/index.js';
import { FinanceEvents } from '../server/events/events.js';
import { ReturnEstimates } from '../server/events/return-estimates.js';
import { catchUp } from '../server/events/catch-up.js';
import { FinanceInvoiceConfirm } from '../server/cash/invoice-confirm.js';
import { quietLog } from './finance-catch-up-fixture.js';
import { returnFixture } from './finance-costing-fixture.js';
import { bill as invoiceInput, maker, postDrafts } from './finance-fixture.js';

type Returns = ReturnType<typeof returnFixture>;
/** 退 quantity 张这批到货 */
const giveBack = (f: Returns, requestId: string, quantity: string, date = '2026-02-08') =>
  f.returns.create(maker, { arrivalId: f.received.id, date, reason: '虚构质量问题', requestId, lines: [{ lineIndex: 0, quantity }] });

/** 一张到货退 n 次、每次 1 张，同步冲完暂估后，再问“有没有要记的退货”发出的语句条数 */
function pendingStatements(n: number) {
  const f = returnFixture();
  try {
    // 同一张到货的下一张退货要等上一张出的暂估凭证记了账才冲，一次同步冲一张
    for (let i = 0; i < n; i++) {
      giveBack(f, 'return-' + i, '1');
      new FinanceEvents(f.s).sync(maker);
      postDrafts(f.s);
    }
    assert.equal(count(f.s.db, "SELECT count(*) FROM fin_vouchers WHERE module_source='purchase_return' AND reversal_of IS NULL"), n, '每张都冲了');
    const prepare = mock.method(f.s.db, 'prepare');
    assert.equal(new ReturnEstimates(f.s, maker).pending(), false, '都冲过了，没有要记的');
    return prepare.mock.callCount();
  } finally {
    f.s.close();
  }
}

test('财务挑要记的退货：语句条数不随退货多少变（1 张和 5 张一样）', () => {
  assert.equal(pendingStatements(5), pendingStatements(1));
});

/** 到货先到票、再退 n 次（这些退货永远等红票、不冲暂估），每个财务请求前的补扫发出的语句条数 */
function invoicedStatements(n: number) {
  const f = returnFixture();
  try {
    const bill = f.invoices.create(maker, invoiceInput('purchase', 'FULL', { date: '2026-02-06' }));
    f.invoices.link(maker, bill.id, { version: 1, requestId: 'link', links: [{ obligationId: f.payable, amount: 10000 }] });
    new FinanceInvoiceConfirm(f.s).confirm(maker, bill.id, { version: 2, requestId: 'confirm' });
    postDrafts(f.s);
    for (let i = 0; i < n; i++) giveBack(f, 'return-' + i, '1');
    catchUp(f.s, maker, quietLog);
    const prepare = mock.method(f.s.db, 'prepare');
    assert.equal(catchUp(f.s, maker, quietLog).processed, 0, '到票后的退货不冲暂估');
    return prepare.mock.callCount();
  } finally {
    f.s.close();
  }
}

test('到票后才退的货越积越多：每个财务请求前的补扫语句条数不跟着涨（1 张和 5 张一样），这些退货一张都不读', () => {
  assert.equal(invoicedStatements(5), invoicedStatements(1));
});
