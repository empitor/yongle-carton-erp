// 账簿和财务启用（modules/finance/server/ledger/books.ts）：没启用时账簿是空的、不报错；早于启用月份的说清从哪个月起；
// 助手没启用时查明细账说“财务还没启用”（内存库、虚构数据）
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Store } from '../../core/server/index.js';
import { readFinanceTool } from '../server/assistant.js';
import { FinanceBooks } from '../server/ledger/books.js';
import { quietLog } from './finance-catch-up-fixture.js';
import { maker, newSettings } from './finance-fixture.js';

test('没启用财务时打开账簿是空的一页，不报“账簿期间必须在财务启用之后”；导出也一样', async () => {
  const s = new Store(':memory:');
  try {
    const books = new FinanceBooks(s);
    for (const kind of ['balance', 'general', 'detail', 'journal', 'auxiliary', 'cash', 'bank'] as const) {
      const page = books.read(maker, kind, { period: '2026-01' });
      assert.deepEqual([page.rows.length, page.filteredRecords, page.period], [0, 0, '2026-01'], kind);
    }
    assert.ok((await books.export(maker, 'balance', { period: '2026-01' }).bytes).length > 0, '导出空表');
  } finally {
    s.close();
  }
});

test('启用以后查启用月份以前的账簿，说清账簿从启用月份起才有', () => {
  const s = new Store(':memory:');
  try {
    newSettings(s, '2026-03');
    const books = new FinanceBooks(s);
    assert.throws(() => books.read(maker, 'balance', { period: '2026-01' }), /账簿从启用月份 2026-03 起才有/);
    assert.equal(books.read(maker, 'balance', { period: '2026-03' }).period, '2026-03');
  } finally {
    s.close();
  }
});

test('没启用财务时助手查明细账，说“财务还没启用”', () => {
  const s = new Store(':memory:');
  try {
    assert.throws(() => readFinanceTool(s, maker, 'finance.ledger', { period: '2026-01' }, quietLog), /财务还没启用/);
  } finally {
    s.close();
  }
});
