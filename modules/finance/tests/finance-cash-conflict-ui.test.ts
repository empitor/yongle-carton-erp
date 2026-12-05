// 资金发票页的两处写完以后（modules/finance/web/cash/cash-api.ts）：
// “撤销这笔收付款”被 409 拒时，这笔已被别人改过就读回最新的、换成请人核对的话（窗口原地换成最新的，不用整页刷新）；
// 没改过的拒绝（比如有核销要先撤）照服务端原话报。银行流水匹配、解除匹配回的是写完的这笔流水，详情留着换成它。
// 详情面板没有能点按钮的测试层：匹配、解除匹配的处理扫源码看（不关详情、把回的流水交给 shown）。
// 不开浏览器：fetch 换成替身，虚构数据。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cancelChangedMessage, cancelCashDocument, matchBankRow } from '../web/cash/cash-api.js';
import { json, signedIn, stubBrowser } from '../../../tests/support/browser-fixture.js';

const doc = { id: 5, version: 2 };
const body = { date: '2026-03-01', reason: '金额录错' };
/** 发出去的业务请求（不算读登录状态）：方法和地址 */
const sent = (browser: ReturnType<typeof stubBrowser>) =>
  browser.calls.filter((c) => c.url !== '/api/auth/state').map((c) => [c.init?.method ?? 'GET', c.url]);

test('撤销收付款：这笔刚被别人改过（版本变了）被拒时，读回最新的这笔，请人核对后再撤销', async () => {
  const browser = stubBrowser((url, init) => {
    if (url === '/api/auth/state') return signedIn();
    if (init?.method === 'POST') return json(409, { message: '记录已更新，请刷新后重试。' });
    return json(200, { id: 5, version: 3, status: 'confirmed', allocations: [] });
  });
  try {
    await assert.rejects(cancelCashDocument(doc, body), { message: cancelChangedMessage });
    assert.deepEqual(sent(browser), [
      ['POST', '/api/finance/cash/documents/5/cancel'],
      ['GET', '/api/finance/cash/documents/5'],
    ]);
    assert.doesNotMatch(cancelChangedMessage, /刷新/);
  } finally {
    browser.restore();
  }
});

test('撤销收付款：这笔没被改过的拒绝（有核销要先撤）照服务端原话报', async () => {
  const refused = '请先撤销核销，已生成的核销红冲须先记账。';
  const browser = stubBrowser((url, init) => {
    if (url === '/api/auth/state') return signedIn();
    if (init?.method === 'POST') return json(409, { message: refused });
    return json(200, { id: 5, version: 2, status: 'confirmed', allocations: [] });
  });
  try {
    await assert.rejects(cancelCashDocument(doc, body), { message: refused });
  } finally {
    browser.restore();
  }
});

test('撤销收付款：别的出错（不是 409）照原话报，不另读', async () => {
  const browser = stubBrowser((url) =>
    url === '/api/auth/state' ? signedIn() : json(422, { message: '撤销日期不能早于收付款日期。' }),
  );
  try {
    await assert.rejects(cancelCashDocument(doc, body), { message: '撤销日期不能早于收付款日期。' });
    assert.equal(sent(browser).length, 1);
  } finally {
    browser.restore();
  }
});

test('银行流水匹配：回的是写完的这笔流水（已匹配、新版本），详情换成它接着显示', async () => {
  const fresh = {
    id: 9, account_id: 1, date: '2026-03-02', amount_cents: 10000, reference: null, party_name: '虚构客户',
    description: '货款', fingerprint: 'f', voucher_id: 12, entry_position: 1, version: 4,
    entries: [{ voucherId: 12, position: 1 }],
  };
  const browser = stubBrowser((url) => (url === '/api/auth/state' ? signedIn() : json(200, fresh)));
  try {
    const row = await matchBankRow({ id: 9, version: 3 }, { voucherId: 12, position: 1 });
    assert.equal(row.voucher_id, 12);
    assert.equal(row.version, 4);
    assert.deepEqual(sent(browser), [['PUT', '/api/finance/bank/rows/9/match']]);
  } finally {
    browser.restore();
  }
});

test('银行流水详情：匹配和解除匹配走同一个处理，写完把回的流水交给 shown、不关详情', () => {
  const panel = readFileSync('modules/finance/web/cash/BankRowPanel.tsx', 'utf8');
  const handler = panel.match(/const match: Match = \(body, message\) =>[\s\S]*?\r?\n {4}\}\);/)?.[0];
  assert.ok(handler, '找不到 BankRowPanel 里的 match 处理');
  assert.match(handler, /shown\(await matchBankRow\(row, body\)\)/);
  assert.doesNotMatch(handler, /close\(\)/);
  // 建议里的“匹配”和右上的“解除匹配”都调这个处理
  assert.match(panel, /onClick: \(\) => match\(\{ voucherId: null \}/);
  assert.match(panel, /onClick=\{\(\) =>\s+match\(/);
});
