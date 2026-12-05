// 凭证的规矩（modules/finance/server/ledger/ledger.ts）：审核、记账要审核权限并记下经办人，版本对不上拒绝，作废的不能再动，
// 已结账期间的凭证不能往前走，红冲日期可以和原凭证同一天，资金科目要标现金流量；停用、不存在、非末级科目和辅助项不符拒收，
// 停用前记账的照样能红冲；资金单凭证只认收付款入口作废、红冲；来源凭证作废放回事件；核销红字凭证记账才算撤销完。
// 变异测试凭证组（stryker.config.mjs 的 voucher）点名跑这份。内存库、虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Store } from '../../core/server/index.js';
import { FinanceLedger } from '../server/ledger/ledger.js';
import { FinanceSettings } from '../server/base/settings.js';
import { FinanceSettlements } from '../server/cash/settlements.js';
import { pageActor } from '../../../tests/support/actor-fixture.js';
import { FinanceEvents } from '../server/events/events.js';
import { FinanceEventVouchers } from '../server/events/event-voucher.js';
import { FinanceAllocations } from '../server/cash/allocations.js';
import { approver, maker, newSettings, post, postDrafts, physical, deliveryDoc, event, obligation, funds } from '../../../tests/finance/finance-fixture.js';

const clerk = pageActor({ id: 'fictional-clerk', name: '虚构会计', role: 'admin' as const, permissions: ['finance:view', 'finance:edit'] });
const voucher = {
  requestId: 'voucher',
  date: '2026-01-20',
  description: '虚构投入',
  entries: [
    { accountCode: '1002', debit: 110, credit: 0, cashFlow: '投入资本' },
    { accountCode: '3001', debit: 0, credit: 110 },
  ],
};

function setup() {
  const store = new Store(':memory:');
  newSettings(store);
  return { store, ledger: new FinanceLedger(store) };
}

test('只有制单权限的账号能制单、提交，不能审核、记账；审核、记账记下各自的经办人', () => {
  const { store, ledger } = setup();
  try {
    const id = Number(ledger.create(clerk, voucher).header.id);
    ledger.transition(clerk, id, 'submit', { version: 1, requestId: 'submit' });
    assert.throws(() => ledger.transition(clerk, id, 'approve', { version: 2, requestId: 'approve-clerk' }), /没有执行此操作的权限/);
    const approved = ledger.transition(approver, id, 'approve', { version: 2, requestId: 'approve' }).header;
    assert.deepEqual([approved.status, approved.approver_id, approved.poster_id], ['approved', approver.id, null]);
    assert.throws(() => ledger.transition(clerk, id, 'post', { version: 3, requestId: 'post-clerk' }), /没有执行此操作的权限/);
    const posted = ledger.transition(maker, id, 'post', { version: 3, requestId: 'post' }).header;
    assert.deepEqual([posted.status, posted.approver_id, posted.poster_id], ['posted', approver.id, maker.id]);
  } finally {
    store.close();
  }
});

test('版本号对不上的提交、红冲都拒绝，提示刷新', () => {
  const { store, ledger } = setup();
  try {
    const draft = Number(ledger.create(maker, voucher).header.id);
    assert.throws(() => ledger.transition(maker, draft, 'submit', { version: 9, requestId: 'stale-submit' }), /记录已更新，请刷新后重试/);
    const id = Number(ledger.create(maker, { ...voucher, requestId: 'posted' }).header.id);
    post(store, id);
    assert.throws(
      () => ledger.reverse(maker, id, { version: 3, requestId: 'stale-red', date: '2026-01-25', description: '虚构冲销' }),
      /记录已更新，请刷新后重试/,
    );
  } finally {
    store.close();
  }
});

test('作废的凭证不能再改、也不能再提交', () => {
  const { store, ledger } = setup();
  try {
    const id = Number(ledger.create(maker, voucher).header.id);
    ledger.transition(maker, id, 'void', { version: 1, requestId: 'void' });
    assert.throws(() => ledger.update(maker, id, { ...voucher, requestId: 'edit-void', version: 2 }), /凭证已作废/);
    assert.throws(() => ledger.transition(maker, id, 'submit', { version: 2, requestId: 'submit-void' }), /凭证已作废/);
  } finally {
    store.close();
  }
});

test('期间结账以后，那个月的凭证不能再提交', () => {
  const { store, ledger } = setup();
  try {
    const id = Number(ledger.create(maker, voucher).header.id);
    // 结账流程另有测试，这里直接把期间标成已结账
    store.db.prepare("UPDATE fin_periods SET status='closed' WHERE period='2026-01'").run();
    assert.throws(() => ledger.transition(maker, id, 'submit', { version: 1, requestId: 'submit-closed' }), /该会计期间已结账/);
  } finally {
    store.close();
  }
});

test('红冲日期可以和原凭证同一天', () => {
  const { store, ledger } = setup();
  try {
    const id = Number(ledger.create(maker, voucher).header.id);
    post(store, id);
    const red = ledger.reverse(maker, id, { version: 4, requestId: 'red', date: '2026-01-20', description: '虚构冲销' }).header;
    assert.deepEqual([red.reversal_of, red.date], [id, '2026-01-20']);
  } finally {
    store.close();
  }
});

test('资金科目没标现金流量项目的凭证拒收', () => {
  const { store, ledger } = setup();
  try {
    const [cash, capital] = voucher.entries;
    assert.throws(
      () => ledger.create(maker, { ...voucher, requestId: 'no-flow', entries: [{ ...cash, cashFlow: undefined }, capital] }),
      /现金与银行科目分录必须标记现金流量项目/,
    );
  } finally {
    store.close();
  }
});

const capital = { accountCode: '3001', debit: 0, credit: 110 };
const cashIn = voucher.entries[0];
const settings = (store: Store) => new FinanceSettings(store);
/** 停用一个科目（只改启用状态，已用过的科目也能停） */
function disable(store: Store, code: string) {
  const account = settings(store).accounts(maker).find((a) => a.code === code);
  assert.ok(account, '有科目 ' + code);
  settings(store).saveAccount(maker, {
    requestId: 'disable-' + code,
    version: account.version,
    account: {
      code,
      name: account.name,
      category: account.category,
      direction: account.direction,
      cashKind: account.cash_kind,
      auxiliary: account.auxiliary,
      enabled: false,
    },
  });
}

test('停用的科目：新凭证、改草稿和停用前的草稿都不能用，停用前已记账的凭证照样能红冲、红字凭证能记账', () => {
  const { store, ledger } = setup();
  try {
    const posted = Number(ledger.create(maker, { ...voucher, requestId: 'posted' }).header.id);
    post(store, posted);
    const draft = Number(ledger.create(maker, { ...voucher, requestId: 'draft' }).header.id);
    disable(store, '3001');
    assert.throws(() => ledger.create(maker, { ...voucher, requestId: 'after-disable' }), /凭证科目必须为已启用的末级科目/);
    assert.throws(() => ledger.transition(maker, draft, 'submit', { version: 1, requestId: 'submit-draft' }), /凭证科目必须为已启用的末级科目/);
    assert.throws(() => ledger.update(maker, draft, { ...voucher, requestId: 'edit-draft', version: 1 }), /凭证科目必须为已启用的末级科目/);
    const red = ledger.reverse(maker, posted, { version: 4, requestId: 'red', date: '2026-01-25', description: '虚构冲销' }).header;
    post(store, red.id);
    assert.equal(ledger.get(maker, red.id).header.status, 'posted');
  } finally {
    store.close();
  }
});

test('科目不存在、不是末级、辅助项和科目要求对不上的分录拒收', () => {
  const { store, ledger } = setup();
  try {
    const create = (entries: unknown[], requestId: string) => () => ledger.create(maker, { ...voucher, requestId, entries });
    assert.throws(create([cashIn, { ...capital, accountCode: '3999' }], 'missing'), /凭证科目必须为已启用的末级科目/);
    assert.throws(create([cashIn, { ...capital, accountCode: '2221' }], 'parent'), /凭证科目必须为已启用的末级科目/);
    assert.throws(create([cashIn, { ...capital, accountCode: '1122' }], 'no-auxiliary'), /分录辅助项与科目要求不一致/);
    const customer = { kind: 'customer', id: '1', name: '虚构客户' };
    assert.throws(create([cashIn, { ...capital, auxiliary: customer }], 'extra-auxiliary'), /分录辅助项与科目要求不一致/);
  } finally {
    store.close();
  }
});

test('库里的分录被改得只剩一行时，提交时按“至少两条分录”拒绝', () => {
  const { store, ledger } = setup();
  try {
    const id = Number(ledger.create(maker, voucher).header.id);
    // 模拟库里内容坏了：直接删掉第二行分录
    store.db.prepare('DELETE FROM fin_entries WHERE voucher_id=? AND position=2').run(id);
    assert.throws(() => ledger.transition(maker, id, 'submit', { version: 1, requestId: 'submit-one' }), /至少填写两条分录/);
  } finally {
    store.close();
  }
});

const cashier = pageActor({ id: 'fictional-cashier', name: '虚构出纳', role: 'admin' as const, permissions: ['finance:view', 'finance:cash'] });
/** 确认一张收款（不记账），返回它生成的资金单凭证编号 */
function cashVoucher(store: Store) {
  const cash = new FinanceSettlements(store);
  const saved = cash.saveCash(maker, {
    requestId: 'cash',
    kind: 'receipt',
    accountId: 1,
    partyId: 1,
    date: '2026-01-15',
    amount: 5000,
    method: '银行',
    description: '虚构收款',
  });
  cash.confirm(maker, saved.id, { version: 1, requestId: 'confirm-cash', allocations: [] });
  const found = store.db.prepare("SELECT id FROM fin_vouchers WHERE module_source='cash'").get();
  assert.ok(found, '收款生成了资金单凭证');
  return { id: Number(found.id), cashId: Number(saved.id) };
}

test('出纳的作废只认收付款入口撤回资金单凭证：别的动作、不是收付款入口、不是资金单凭证都拒绝', () => {
  const { store, ledger } = setup();
  try {
    const { id } = cashVoucher(store);
    const manual = Number(ledger.create(maker, voucher).header.id);
    const ref = (requestId: string) => ({ version: 1, requestId });
    const onlyCash = /此操作仅适用于资金单凭证/;
    assert.throws(() => ledger.transition(cashier, id, 'submit', ref('cash-submit'), { cash: true, linked: true }), onlyCash);
    assert.throws(() => ledger.transition(cashier, id, 'void', ref('cash-unlinked'), { cash: true }), onlyCash);
    assert.throws(() => ledger.transition(cashier, manual, 'void', ref('cash-manual'), { cash: true, linked: true }), onlyCash);
    assert.throws(
      () => ledger.transition(maker, id, 'void', ref('page-void')),
      /这张凭证由别的财务功能生成，请到来源页面撤回/,
      '凭证页不能直接作废资金单凭证',
    );
    assert.equal(ledger.transition(cashier, id, 'void', ref('cash-void'), { cash: true, linked: true }).header.status, 'void');
  } finally {
    store.close();
  }
});

test('出纳的红冲只认收付款入口冲资金单凭证；红字凭证记下和原凭证同一个来源', () => {
  const { store, ledger } = setup();
  try {
    const { id, cashId } = cashVoucher(store);
    post(store, id);
    const manual = Number(ledger.create(maker, voucher).header.id);
    post(store, manual);
    const red = (requestId: string) => ({ version: 4, requestId, date: '2026-01-25', description: '虚构冲销' });
    const onlyCash = /此操作仅适用于资金单凭证/;
    assert.throws(() => ledger.reverse(cashier, id, red('cash-unlinked'), { cash: true }), onlyCash);
    assert.throws(() => ledger.reverse(cashier, manual, red('cash-manual'), { cash: true, linked: true }), onlyCash);
    assert.throws(
      () => ledger.reverse(maker, id, red('page-red')),
      /这张凭证由别的财务功能生成，请到来源页面红字冲销/,
      '凭证页不能直接红冲资金单凭证',
    );
    const reversal = ledger.reverse(cashier, id, red('cash-red'), { cash: true, linked: true }).header;
    assert.deepEqual([reversal.reversal_of, reversal.module_source, reversal.module_id], [id, 'cash', cashId]);
    assert.throws(
      () => ledger.reverse(cashier, id, red('cash-red'), { cash: true }),
      /同一请求凭据已用于不同内容/,
      '同一个请求号不经收付款入口再发一次，不算重放那次红冲',
    );
  } finally {
    store.close();
  }
});

/** 1 月 5 日送 1 只（100 元）进财务，生成来源凭证（草稿）；返回那条财务事件 */
function bookedDelivery(store: Store) {
  physical(store, 1, 'delivery', '2026-01-05', deliveryDoc('1'));
  new FinanceEvents(store).sync(maker);
  new FinanceEventVouchers(store).generate(maker, event(store, 1).id, { version: 1, requestId: 'generate-1' });
  return event(store, 1);
}

test('来源事件生成的凭证由来源那边作废：事件回到“待生成凭证”、清掉凭证号，能重新生成', () => {
  const { store, ledger } = setup();
  try {
    const booked = bookedDelivery(store);
    assert.equal(booked.status, 'generated');
    const id = Number(booked.voucher_id);
    ledger.transition(maker, id, 'void', { version: 1, requestId: 'void-event' }, { linked: true });
    const released = event(store, 1);
    assert.deepEqual([released.status, released.voucher_id], ['ready', null]);
    assert.equal(obligation(store, 1).voucher_id, null, '往来跟着凭证一起回到待生成');
  } finally {
    store.close();
  }
});

test('撤销已记账的核销：红字凭证提交、审核时核销还在“冲销中”，记账以后才算撤销完', () => {
  const { store } = setup();
  try {
    const cash = new FinanceSettlements(store);
    bookedDelivery(store);
    postDrafts(store);
    const owed = obligation(store, 1);
    const receipt = funds(store, cash, { kind: 'receipt', date: '2026-01-06', amount: 10000 }, [
      { obligationId: Number(owed.id), version: Number(owed.version), amount: 10000 },
    ]);
    const allocated = store.db.prepare('SELECT id,version FROM fin_allocations WHERE cash_id=? AND reversal_of IS NULL').get(receipt);
    assert.ok(allocated, '收款核销了那笔应收');
    new FinanceAllocations(store).revoke(maker, allocated.id, {
      version: Number(allocated.version),
      requestId: 'revoke',
      date: '2026-01-10',
      reason: '虚构：核销错了',
    });
    const status = () => store.db.prepare('SELECT status FROM fin_allocations WHERE id=?').get(allocated.id)?.status;
    const red = store.db.prepare("SELECT id FROM fin_vouchers WHERE reversal_of IS NOT NULL AND status='draft'").get();
    assert.ok(red, '撤销核销出了一张红字凭证');
    const ledger = new FinanceLedger(store),
      id = Number(red.id);
    ledger.transition(maker, id, 'submit', { version: 1, requestId: 'red-submit' });
    ledger.transition(approver, id, 'approve', { version: 2, requestId: 'red-approve' });
    assert.equal(status(), 'reversing', '红字凭证还没记账，核销仍在冲销中');
    ledger.transition(approver, id, 'post', { version: 3, requestId: 'red-post' });
    assert.equal(status(), 'revoked');
  } finally {
    store.close();
  }
});
