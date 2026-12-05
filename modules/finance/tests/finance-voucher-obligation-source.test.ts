// 手工往来生成的凭证：凭证详情的“来源”和往来页逐笔的“单据”同一写法（“手工应收 01-31 1.00”），不只写“往来单”。
// 虚构数据，只用内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Store } from '../../core/server/index.js';
import { FinanceLedger } from '../server/ledger/ledger.js';
import { FinanceParties } from '../server/parties/parties.js';
import { voucherSourceText } from '../web/labels.js';
import { obligationSource } from '../web/parties/shared.js';
import { maker, newSettings } from './finance-fixture.js';

test('手工应收、手工应付生成的凭证，来源写“手工应收 月-日 金额”，和往来页逐笔那一行一样', () => {
  const s = new Store(':memory:');
  try {
    newSettings(s);
    const parties = new FinanceParties(s);
    for (const [kind, counterAccount, word] of [
      ['receivable', '5001', '手工应收'],
      ['payable', '5401', '手工应付'],
    ] as const) {
      const created = parties.create(maker, {
        requestId: 'manual-' + kind,
        kind,
        partyId: 1,
        date: '2026-01-31',
        amount: 100,
        description: '虚构往来',
        counterAccount,
      });
      const source = new FinanceLedger(s).get(maker, created.voucher_id).source;
      assert.equal(voucherSourceText(source), word + ' 01-31 1.00');
      const row = parties.obligations(maker, { kind }).rows.find((r) => r.id === created.id);
      assert.ok(row);
      assert.equal(voucherSourceText(source), obligationSource(row), '和往来页逐笔的“单据”一样');
    }
  } finally {
    s.close();
  }
});
