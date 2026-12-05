// 未到票退货冲了暂估、之后到了票，再撤销退货：自动恢复退掉那部分暂估，摘要写明（全部是虚构数据，只用内存库）。
// 没到票就撤销的见 finance-purchase-returns.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bill as invoiceInput, maker, obligationRow, postDrafts, supervisor } from '../../../tests/finance/finance-fixture.js';
import { returnFixture } from '../../../tests/finance/finance-costing-fixture.js';
import { businessChanges } from '../../../tests/support/business-changes-fixture.js';
import { FinanceInvoiceConfirm } from '../server/cash/invoice-confirm.js';
import { FinanceEvents } from '../server/events/events.js';
import { FinanceDerivedVouchers } from '../server/ledger/derived-vouchers.js';
import { FinanceCosting } from '../server/costing/costing.js';
import { FinanceReports } from '../server/reports/reports.js';
import { voucherDetail } from '../server/ledger/voucher-read.js';

type Returns = ReturnType<typeof returnFixture>;

/**
 * 2 月 8 日未到票退 3 张（冲 30 元暂估、记账），2 月 10 日到票 net 分（默认 70 元，转回同样多的暂估；记账），
 * 2 月 20 日撤销退货；返回补扫函数
 */
function invoicedThenUndone(f: Returns, net = 7000) {
  const sync = () => new FinanceEvents(f.s).sync(maker);
  const back = f.returns.create(maker, { arrivalId: f.received.id, date: '2026-02-08', reason: '虚构质量问题', requestId: 'return-1', lines: [{ lineIndex: 0, quantity: '3' }] });
  sync();
  postDrafts(f.s);
  const first = f.invoices.create(maker, invoiceInput('purchase', 'NET-' + net, { date: '2026-02-10', net, gross: net }));
  f.invoices.link(maker, first.id, { version: 1, requestId: 'link-' + net, links: [{ obligationId: f.payable, amount: net, estimateAmount: net }] });
  new FinanceInvoiceConfirm(f.s).confirm(maker, first.id, { version: 2, requestId: 'confirm-' + net });
  postDrafts(f.s);
  const current = f.s.db.prepare('SELECT version FROM purchase_returns WHERE id=?').get(back.id);
  f.returns.reverse(supervisor, back.id, { version: Number(current?.version), reason: '虚构退错了' });
  businessChanges(f.s).moveMovements({ kind: 'purchase_return', id: back.id }, '2026-02-20', true);
  businessChanges(f.s).returnReversedAt(back.id, '2026-02-20T02:00:00.000Z');
  return sync;
}

/** 最近那张退货撤销恢复暂估的凭证 */
const restoreVoucher = (f: Returns) =>
  f.s.db
    .prepare(
      "SELECT id,version,status,description FROM fin_vouchers WHERE module_source='purchase_return' AND reversal_of IS NULL AND description LIKE '退货撤销恢复暂估%' ORDER BY id DESC LIMIT 1",
    )
    .get();

test('未到票退 3 张冲 30、按 70 到票、再撤销退货：恢复 30 元暂估，应付 100；成本 10 张 100 元；再开 30 元蓝票能关联、余量暂估归 0', () => {
  const f = returnFixture();
  try {
    const sync = () => new FinanceEvents(f.s).sync(maker);
    const back = f.returns.create(maker, { arrivalId: f.received.id, date: '2026-02-08', reason: '虚构质量问题', requestId: 'return-1', lines: [{ lineIndex: 0, quantity: '3' }] });
    sync();
    postDrafts(f.s);
    const confirm = new FinanceInvoiceConfirm(f.s);
    const first = f.invoices.create(maker, invoiceInput('purchase', 'NET-70', { date: '2026-02-10', net: 7000, gross: 7000 }));
    f.invoices.link(maker, first.id, { version: 1, requestId: 'link-70', links: [{ obligationId: f.payable, amount: 7000 }] });
    confirm.confirm(maker, first.id, { version: 2, requestId: 'confirm-70' });
    postDrafts(f.s);
    assert.equal(obligationRow(f.s, f.payable).estimate_remaining, 0, '到票以后暂估全部转回');
    const current = f.s.db.prepare('SELECT version FROM purchase_returns WHERE id=?').get(back.id);
    f.returns.reverse(supervisor, back.id, { version: Number(current?.version), reason: '虚构退错了' });
    businessChanges(f.s).moveMovements({ kind: 'purchase_return', id: back.id }, '2026-02-20', true);
    businessChanges(f.s).returnReversedAt(back.id, '2026-02-20T02:00:00.000Z');
    sync();
    postDrafts(f.s);
    const restored = obligationRow(f.s, f.payable);
    assert.deepEqual([restored.amount_cents, restored.estimate_remaining], [10000, 3000], '应付 100，其中 30 是恢复的暂估');
    assert.deepEqual([f.ledger('2202'), f.ledger('1403')], [-10000, 10000]);
    const description = f.s.db
      .prepare("SELECT description FROM fin_vouchers WHERE module_source='purchase_return' AND reversal_of IS NULL ORDER BY id DESC LIMIT 1")
      .get()?.description;
    assert.match(String(description), /^退货撤销恢复暂估 .+已到票/, '摘要写明是到票以后恢复的');
    sync();
    assert.equal(obligationRow(f.s, f.payable).estimate_remaining, 3000, '恢复过的不再恢复');
    const c = f.costed();
    assert.deepEqual([Number(c.in_qty), Number(c.in_cents), Number(c.end_qty)], [10000, 10000, 10000], '10 张、100 元');
    const second = f.invoices.create(maker, invoiceInput('purchase', 'NET-30', { date: '2026-02-25', net: 3000, gross: 3000 }));
    f.invoices.link(maker, second.id, { version: 1, requestId: 'link-30', links: [{ obligationId: f.payable, amount: 3000 }] });
    confirm.confirm(maker, second.id, { version: 2, requestId: 'confirm-30' });
    postDrafts(f.s);
    const done = obligationRow(f.s, f.payable);
    assert.deepEqual([done.amount_cents, done.estimate_remaining], [10000, 0]);
    assert.deepEqual([f.ledger('2202'), f.ledger('1403')], [-10000, 10000]);
  } finally {
    f.s.close();
  }
});

test('恢复暂估的凭证在流水所在月份算完成本、结账以后才记（落到 3 月）：3 月成本计算把 30 元补进库存，和 1403 一致', () => {
  const f = returnFixture();
  try {
    const sync = invoicedThenUndone(f);
    f.costed();
    f.s.db.prepare("INSERT INTO fin_periods(period,status) VALUES('2026-02','closed') ON CONFLICT(period) DO UPDATE SET status='closed'").run();
    sync();
    postDrafts(f.s);
    assert.match(String(restoreVoucher(f)?.description), /在应付往来详情里红字冲销本凭证/, '摘要写的是真能走的路');
    new FinanceCosting(f.s).run(maker, { period: '2026-03', requestId: 'cost-mar' });
    postDrafts(f.s);
    const row = f.s.db.prepare('SELECT end_qty,end_cents FROM fin_inventory_costs WHERE period=? AND stock_id=?').get('2026-03', f.raw.id);
    const gl = new FinanceReports(f.s)
      .balances(maker, '2026-03')
      .filter((r) => r.account_code.startsWith('1403'))
      .reduce((n, r) => n + r.ending, 0);
    assert.deepEqual([Number(row?.end_qty), Number(row?.end_cents), gl], [10000, 10000, 10000]);
  } finally {
    f.s.close();
  }
});

test('发票其实含了那 3 张：恢复暂估的凭证没记账时不能撤回（要先记账），记账以后红冲，应付和暂估余额改回、成本也扣回，补扫不再恢复', () => {
  const f = returnFixture();
  try {
    const sync = invoicedThenUndone(f);
    sync();
    const derived = new FinanceDerivedVouchers(f.s);
    const draft = restoreVoucher(f);
    assert.throws(
      () => derived.withdraw(maker, draft?.id, { version: Number(draft?.version), requestId: 'withdraw-restore', reason: '虚构：发票已含' }),
      /先记账/,
    );
    postDrafts(f.s);
    const posted = restoreVoucher(f);
    derived.reverse(maker, posted?.id, { version: Number(posted?.version), requestId: 'reverse-restore', reason: '虚构：发票已含', date: '2026-02-26' });
    postDrafts(f.s);
    const kinds = f.s.db
      .prepare("SELECT id FROM fin_vouchers WHERE module_source='purchase_return' ORDER BY id")
      .all()
      .map((v) => {
        const source = voucherDetail(f.s.db, Number(v.id)).source;
        return source && 'record' in source ? source.record?.kind : undefined;
      });
    assert.deepEqual(
      [...new Set(kinds.filter((k) => k !== undefined))],
      ['return_reduce', 'return_restore', 'return_restore_undo'],
      '凭证来源分得出退货冲暂估、退货撤销恢复暂估、撤销恢复暂估（到票时红冲暂估的红字凭证跟着挂在退货单上，不在这三种里）',
    );
    const undone = obligationRow(f.s, f.payable);
    assert.deepEqual([undone.amount_cents, undone.estimate_remaining, undone.estimate_voucher_id], [7000, 0, null]);
    assert.deepEqual([f.ledger('2202'), f.ledger('1403')], [-7000, 7000]);
    sync();
    postDrafts(f.s);
    assert.equal(obligationRow(f.s, f.payable).amount_cents, 7000, '红冲过的恢复不再恢复');
    const c = f.costed();
    assert.deepEqual([Number(c.in_qty), Number(c.in_cents), Number(c.end_qty)], [10000, 7000, 10000], '数量回来了，金额只有发票的 70 元');
  } finally {
    f.s.close();
  }
});

test('部分到票 50 元后撤销退货、再红冲恢复凭证：应付 70→100→70、余量暂估 20→50→20，2202、1403 和成本表一致', () => {
  const f = returnFixture();
  try {
    const sync = invoicedThenUndone(f, 5000);
    const state = () => {
      const o = obligationRow(f.s, f.payable);
      return [o.amount_cents, o.estimate_remaining, f.ledger('2202'), f.ledger('1403')];
    };
    assert.deepEqual(state(), [7000, 2000, -7000, 7000], '到票 50 元，还剩 20 元暂估');
    sync();
    postDrafts(f.s);
    assert.deepEqual(state(), [10000, 5000, -10000, 10000], '恢复 30 元暂估');
    const posted = restoreVoucher(f);
    new FinanceDerivedVouchers(f.s).reverse(maker, posted?.id, { version: Number(posted?.version), requestId: 'reverse-restore', reason: '虚构：发票已含', date: '2026-02-26' });
    postDrafts(f.s);
    assert.deepEqual(state(), [7000, 2000, -7000, 7000], '红冲恢复以后回到 20 元暂估');
    const replacement = f.s.db
      .prepare('SELECT coalesce(sum(debit),0) AS debit FROM fin_entries WHERE voucher_id=?')
      .get(obligationRow(f.s, f.payable).estimate_voucher_id);
    assert.equal(Number(replacement?.debit), 2000, '另出的余量暂估凭证是 20 元');
    sync();
    postDrafts(f.s);
    f.costed();
    postDrafts(f.s);
    const row = f.s.db.prepare('SELECT end_qty,end_cents FROM fin_inventory_costs WHERE period=? AND stock_id=?').get('2026-02', f.raw.id);
    assert.deepEqual([Number(row?.end_qty), Number(row?.end_cents), f.ledger('1403')], [10000, 7000, 7000], '成本表 10 张 70 元，和 1403 一致');
    assert.equal(-f.ledger('2202'), obligationRow(f.s, f.payable).amount_cents);
  } finally {
    f.s.close();
  }
});
