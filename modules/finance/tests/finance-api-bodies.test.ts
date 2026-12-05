// 财务写接口的正文：接口表的正文类型从 shared/finance-bodies-<块>.ts 的规则推出，服务端照同一份校验。
// 编号只收数（不收文字数字）、不认识的字段、少了必填的，编译不过（@ts-expect-error，哪天能编译了 tsc 报“没用上”），
// 服务端也拒。虚构数据，只用内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ZodError } from 'zod';
import { Store } from '../../core/server/index.js';
import type { FinanceApi } from '../shared/index.js';
import { FinanceSettlements } from '../server/cash/settlements.js';
import { FinanceNotes } from '../server/cash/notes.js';
import { FinanceParties } from '../server/parties/parties.js';
import { FinanceDepositsInterest } from '../server/parties/deposits-interest.js';
import { FinanceEventHandling } from '../server/events/event-handling.js';
import { FinanceCosting } from '../server/costing/costing.js';
import { maker, newSettings } from './finance-fixture.js';

/** 一条写接口的正文类型 */
type BodyOf<K extends keyof FinanceApi> = FinanceApi[K] extends { body: infer B } ? B : never;

test('资金发票块：收付款、票据、核销、发票的正文按规则定型，编号写成文字编译不过、服务端也拒', () => {
  const cash: BodyOf<'PUT /finance/cash/documents'> = {
    requestId: 'r',
    kind: 'receipt',
    accountId: 1,
    partyId: 1,
    date: '2026-01-15',
    amount: 100,
    method: '银行',
    description: '虚构收款',
  };
  // @ts-expect-error 资金账户编号只收数
  const textAccount: BodyOf<'PUT /finance/cash/documents'> = { ...cash, accountId: '1' };
  // @ts-expect-error 收付款方式只收列出的几种
  const badMethod: BodyOf<'PUT /finance/cash/documents'> = { ...cash, method: '刷卡' };
  // @ts-expect-error 不认识的字段
  const extra: BodyOf<'POST /finance/notes/:id/allocate'> = { requestId: 'r', version: 1, date: '2026-01-15', note: 1 };
  const textAllocation: BodyOf<'POST /finance/cash/documents/:id/allocate'> = {
    requestId: 'r',
    version: 1,
    date: '2026-01-15',
    // @ts-expect-error 核销的往来编号只收数
    allocations: [{ obligationId: '3', version: 1, amount: 100 }],
  };
  // @ts-expect-error 发票少了价税合计
  const noGross: BodyOf<'POST /finance/invoices'> = {
    requestId: 'r',
    direction: 'sale',
    type: '增值税专用发票',
    number: '0001',
    date: '2026-01-15',
    partyId: 1,
    net: 100,
    rate: '13',
    tax: 13,
  };
  assert.ok(textAccount && badMethod && extra && textAllocation && noGross);

  const s = new Store(':memory:');
  try {
    newSettings(s);
    const settlements = new FinanceSettlements(s);
    assert.throws(() => settlements.saveCash(maker, { ...cash, accountId: '1' }), ZodError, '资金账户编号是文字');
    assert.throws(
      () =>
        new FinanceNotes(s).add(maker, {
          requestId: 'note',
          kind: 'receivable',
          partyId: '1',
          number: '虚构0001',
          bank: '虚构银行',
          date: '2026-01-15',
          dueDate: '2026-04-15',
          amount: 100,
        }),
      ZodError,
      '往来单位编号是文字',
    );
    assert.equal(settlements.saveCash(maker, cash).account_id, 1, '编号是数的照收');
  } finally {
    s.close();
  }
});

test('往来和费用资产块：往来、坏账、保证金、账期、费用单、资产、工资的正文按规则定型，编号写成文字编译不过、服务端也拒', () => {
  const obligation: BodyOf<'POST /finance/obligations'> = {
    requestId: 'r',
    kind: 'receivable',
    partyId: 1,
    date: '2026-01-15',
    amount: 100,
    description: '虚构往来',
    counterAccount: '6051',
  };
  // @ts-expect-error 往来单位编号只收数
  const textParty: BodyOf<'POST /finance/obligations'> = { ...obligation, partyId: '1' };
  const badDebt: BodyOf<'POST /finance/obligations/:id/bad-debt'> = {
    requestId: 'r',
    version: 1,
    // @ts-expect-error 坏账只能直接核销或计提准备（票据结算不走这里）
    kind: 'note',
    date: '2026-01-15',
    amount: 100,
    reason: '虚构',
  };
  const deposit: BodyOf<'POST /finance/deposits'> = {
    requestId: 'r',
    kind: 'paid',
    partyKind: 'supplier',
    partyId: 1,
    accountId: 1,
    date: '2026-01-15',
    amount: 100,
    description: '虚构保证金',
  };
  // @ts-expect-error 保证金的资金账户编号只收数
  const textAccount: BodyOf<'POST /finance/deposits'> = { ...deposit, accountId: '1' };
  const monthly = { requestId: 'r', termType: 'monthly', termMonths: 1, paymentDay: '5' } as const;
  // @ts-expect-error 账期月结的付款日是数
  const textDay: BodyOf<'PUT /finance/party-terms/:kind/:id'> = monthly;
  // @ts-expect-error 费用单的动作只收列出的几种
  const badAction: BodyOf<'POST /finance/expenses/:id/transition'> = { requestId: 'r', version: 1, action: 'cancel' };
  const textDispose: BodyOf<'POST /finance/assets/:id/dispose'> = {
    requestId: 'r',
    version: 1,
    date: '2026-01-15',
    // @ts-expect-error 资产处置收款的资金账户编号只收数
    accountId: '1',
    reason: '虚构',
  };
  const pay = { requestId: 'r', period: '2026-01', date: '2026-01-31', accountId: '1' };
  // @ts-expect-error 发工资的资金账户编号只收数
  const textPay: BodyOf<'POST /finance/payroll/pay'> = pay;
  assert.ok(textParty && badDebt && textAccount && textDay && badAction && textDispose && textPay);

  const s = new Store(':memory:');
  try {
    newSettings(s);
    const parties = new FinanceParties(s);
    assert.throws(() => parties.create(maker, { ...obligation, partyId: '1' }), ZodError, '往来单位编号是文字');
    const deposits = new FinanceDepositsInterest(s);
    assert.throws(() => deposits.deposit(maker, { ...deposit, accountId: '1' }), ZodError, '资金账户编号是文字');
  } finally {
    s.close();
  }
});

test('事件、凭证、报表结账块：补税率、来源凭证、成本、预算、结账、模板的正文按规则定型，编号写成文字编译不过、服务端也拒', () => {
  const batch = { requestId: 'r', items: [{ id: '3', version: 1 }] };
  // @ts-expect-error 批量补税率的事件编号只收数
  const textEvent: BodyOf<'POST /finance/tax-completion/batch'> = batch;
  // @ts-expect-error 补税率一行的精确金额是文字（为精度），不收数
  const numberExact: BodyOf<'POST /finance/events/:id/resolve'> = { requestId: 'r', version: 1, lines: [{ exact: 100, mode: '含税', rate: '13' }] };
  // @ts-expect-error 红冲来源凭证要写日期
  const noDate: BodyOf<'POST /finance/source-vouchers/:id/reverse'> = { requestId: 'r', version: 1, reason: '虚构' };
  const costing = { requestId: 'r', period: '2026-01', opening: [{ stockId: '1', unit: '个', quantity: 1, amount: 100 }] };
  // @ts-expect-error 期初成本的库存品编号只收数
  const textStock: BodyOf<'POST /finance/costing'> = costing;
  // @ts-expect-error 预算金额是分的整数
  const textBudget: BodyOf<'PUT /finance/budgets'> = { requestId: 'r', period: '2026-01', accountCode: '6602', amount: '100' };
  // @ts-expect-error 反结账要写原因
  const noReason: BodyOf<'POST /finance/closing/reopen'> = { requestId: 'r', version: 1, period: '2026-01' };
  // @ts-expect-error 模板各用途对应的科目编码是文字
  const numberAccount: BodyOf<'PUT /finance/templates'> = { requestId: 'r', version: 1, name: 'deposit', mapping: { party: 2241 } };
  assert.ok(textEvent && numberExact && noDate && textStock && textBudget && noReason && numberAccount);

  const s = new Store(':memory:');
  try {
    newSettings(s);
    const handling = new FinanceEventHandling(s);
    assert.throws(() => handling.resolveBatch(maker, batch), ZodError, '事件编号是文字');
    assert.throws(() => new FinanceCosting(s).run(maker, costing), ZodError, '库存品编号是文字');
  } finally {
    s.close();
  }
});
