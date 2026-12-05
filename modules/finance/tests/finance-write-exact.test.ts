// 财务写入的结果、期末执行的明细和登记的结构要一模一样（core 的 exactlyStorable，onceByRequest 和 base/jobs.ts 用）：多出的键不能悄悄去掉，
// 否则同一个请求号第一次和重放回的不一样、期末明细存的和调用方给的不一样。全部是虚构数据，只用内存库
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z } from 'zod';
import { Store, count } from '../../core/server/index.js';
import { financeWrite } from '../server/base/core.js';
import { periodJob } from '../server/base/jobs.js';
import { requestRows } from '../../core/tests/core-support-fixture.js';
import { maker, newSettings } from './finance-fixture.js';

const result = z.object({ a: z.number(), lines: z.array(z.object({ b: z.string() })) });
// 多出的键经变量传进去：类型检查只拦直接写在调用里的多余键，经变量传的拦不住，要防的正是这种
const write = (s: Store, requestId: string, value: z.output<typeof result>) =>
  financeWrite(s, maker, { action: 'test.exact', input: { requestId }, result }, () => value);

test('财务写入：结果和结构一样的照常办、重放回同样的结果；多出键的（哪怕在明细里）不办，报出是哪一处', () => {
  const s = new Store(':memory:');
  try {
    const value = { a: 1, lines: [{ b: 'x' }] };
    assert.deepEqual(write(s, 'same', value), value);
    assert.deepEqual(write(s, 'same', value), value, '重放和第一次一样');
    const extra = { a: 1, lines: [], extra: 2 },
      nested = { a: 1, lines: [{ b: 'x', c: 3 }] };
    assert.throws(() => write(s, 'extra', extra), /extra/);
    assert.throws(() => write(s, 'nested', nested), /lines\.0\.c/);
    assert.equal(requestRows(s).filter((r) => ['extra', 'nested'].includes(r.request_id)).length, 0);
  } finally {
    s.close();
  }
});

test('期末执行：明细多出结构外的键不记、不悄悄去掉，报出是哪一处', () => {
  const s = new Store(':memory:');
  try {
    newSettings(s);
    const job = (details: { assets: number }) =>
      periodJob(s, maker, {
        period: '2026-01',
        kind: 'depreciation',
        voucher: null,
        schema: z.object({ assets: z.number() }),
        details,
      });
    const extra = { assets: 1, extra: true };
    assert.throws(() => job(extra), /extra/);
    assert.equal(count(s.db, 'SELECT count(*) FROM fin_period_jobs'), 0);
    assert.deepEqual(job({ assets: 1 }).details, { assets: 1 });
  } finally {
    s.close();
  }
});
