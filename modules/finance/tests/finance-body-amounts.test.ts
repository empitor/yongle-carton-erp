// 财务写接口的金额：页面把“元”的文字换成分（modules/finance/web/money-input.ts 的 toCents），正文里是分的整数，服务端只认整数分。
// 正文改成只收数字（编号不再收文字）前后跑同一份，结果要一样：0.1+0.2、负数、超长小数、最大金额。虚构数据，只用内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ZodError } from 'zod';
import { Store } from '../../core/server/index.js';
import { toCents } from '../web/money-input.js';
import { FinanceSettlements } from '../server/cash/settlements.js';
import { maker, newSettings } from './finance-fixture.js';

test('元换成分：0.1 加 0.2 正好 30 分，负数照写，超过两位小数、超出安全整数的拒收', () => {
  assert.equal(toCents('0.1') + toCents('0.2'), toCents('0.3'));
  assert.equal(toCents('0.3'), 30);
  assert.equal(toCents('-1'), -100);
  assert.equal(toCents('1,234.5'), 123450);
  assert.equal(toCents('90071992547409.91'), Number.MAX_SAFE_INTEGER);
  assert.throws(() => toCents('1.123456'));
  assert.throws(() => toCents('90071992547409.92'));
});

test('服务端收的金额是整数分：0.1+0.2 这种小数、负数、带小数的分都拦下，最大安全整数照收', () => {
  const s = new Store(':memory:');
  try {
    newSettings(s);
    const cash = new FinanceSettlements(s);
    const save = (amount: number, tag: string) =>
      cash.saveCash(maker, {
        requestId: 'amount-' + tag,
        kind: 'receipt',
        accountId: 1,
        partyId: 1,
        date: '2026-01-15',
        amount,
        method: '银行',
        description: '虚构收款',
      });
    assert.equal(save(30, 'thirty').amount_cents, 30);
    assert.equal(save(Number.MAX_SAFE_INTEGER, 'max').amount_cents, Number.MAX_SAFE_INTEGER);
    for (const [amount, tag] of [
      [0.1 + 0.2, 'float'],
      [-100, 'negative'],
      [0, 'zero'],
      [1.5, 'half-cent'],
      [Number.MAX_SAFE_INTEGER + 2, 'unsafe'],
    ] as const)
      assert.throws(() => save(amount, tag), ZodError, tag);
  } finally {
    s.close();
  }
});
