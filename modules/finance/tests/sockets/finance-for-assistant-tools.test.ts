// 插座 financeForAssistant 的工具（finance.*）：助手拿它们拼工具目录。名字和顺序、只读、参数只收各自用到的几项，
// 读出来的是给模型看的样子（金额是元的文字，应收应付的按单位汇总换成中文叫法），没有财务权限的被拒。
// 重写财务时靠这些测试判断插座有没有接对。全部是虚构数据，只用内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z } from 'zod';
import { Store } from '../../../core/server/index.js';
import { financeForAssistant } from '../../server/index.js';
import { pageActor } from '../../../../tests/support/actor-fixture.js';
import { readAs } from '../../../../tests/support/read-result.js';
import { financeTool, readFinance } from './finance-for-assistant-read.js';

const names = [
  'finance.summary', 'finance.monthly', 'finance.receivables', 'finance.payables',
  'finance.ledger', 'finance.reports', 'finance.invoices', 'finance.cash',
];
const reader = pageActor({ id: 'finance-reader', name: '虚构财务', permissions: ['finance:view'] });
const outsider = pageActor({ id: 'no-finance', name: '虚构只读账号', permissions: [] });

function withStore(work: (store: Store) => void) {
  const store = new Store(':memory:');
  try {
    work(store);
  } finally {
    store.close();
  }
}

test('八条读财务的工具，顺序固定；都只读、不能写，各有说明', () => {
  const { tools } = financeForAssistant;
  assert.deepEqual(tools.map((t) => t.name), names);
  assert.deepEqual(tools.map((t) => t.risk), names.map(() => 'read'));
  assert.deepEqual(tools.filter((t) => t.commit || t.confirmed || t.offers).map((t) => t.name), []);
  assert.equal(new Set(tools.map((t) => t.description)).size, names.length, '说明不能都一样');
});

test('参数只收各自用到的几项：多给的、写错的被拒，条数有默认值', () => {
  assert.deepEqual(financeTool('finance.summary').check({}).args, { limit: 20 });
  assert.deepEqual(financeTool('finance.reports').check({ kind: 'trial', period: '2026-10' }).args, { kind: 'trial', period: '2026-10', limit: 20 });
  assert.throws(() => financeTool('finance.monthly').check({ limit: 5 }), '月度盈亏不收条数');
  assert.throws(() => financeTool('finance.ledger').check({ period: '2026-13' }), '期间写错');
  assert.throws(() => financeTool('finance.cash').check({ limit: 51 }), '一次最多 50 条');
});

test('不启用财务也能查盈亏，按传的日期查那个月，金额是元的文字', () =>
  withStore((store) => {
    const monthly = readAs(readFinance(store, reader, 'finance.monthly', { date: '2026-10-01' }), {
      金额单位: z.literal('元'),
      period: z.literal('2026-10'),
      ordered: z.string(),
    });
    assert.equal(monthly.ordered, '0.00');
  }));

test('应收应付另带按单位汇总，键换成中文叫法', () =>
  withStore((store) => {
    for (const name of ['finance.receivables', 'finance.payables']) {
      const read = readFinance(store, reader, name, { date: '2026-10-31' });
      const summary = readAs(read, { 按单位汇总: z.looseObject({ 截至日期: z.literal('2026-10-31'), 各单位: z.array(z.unknown()), 合计: z.unknown() }) });
      assert.equal('byParty' in summary, false, name);
    }
  }));

test('没有财务权限的账号每一条都被拒', () =>
  withStore((store) => {
    for (const name of names) assert.throws(() => readFinance(store, outsider, name), /权限/, name);
  }));
