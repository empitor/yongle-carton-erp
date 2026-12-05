// 财务页面同一件事只有一种写法：详情面板的 ↑↓ 整个用 steps 传（modules/finance/web/detail.tsx 的 Steps），
// 日期起止用基础模块的 DateFilter、不手写两个日期框，几张叫法表只定义一处、别处引它。扫源码加纯函数，虚构数据。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { bankMatchName, noteKind, noteStates, noteStatusName } from '../web/cash/shared.js';
import { reversalStateName } from '../web/labels.js';

const WEB = 'modules/finance/web/';
/** 财务页面的全部源码：相对 WEB 的路径和内容 */
const webSources = () =>
  readdirSync(WEB, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.tsx?$/.test(f))
    .map((f) => [f.replaceAll('\\', '/'), readFileSync(WEB + f, 'utf8')] as const);

test('详情面板不再一个个转 previous、next：面板收 steps，列表页给 steps={stepper(…)} 或 useDetailRow', () => {
  for (const [file, text] of webSources()) {
    assert.doesNotMatch(text, /previous=\{previous\}|previous\??: \(\) => void/, file + ' 还在单独转 previous');
    // 只有直接画 DetailPanel 的地方可以把 stepper 展开；交给财务自己的面板一律走 steps
    if (text.includes('{...stepper('))
      assert.match(text, /<DetailPanel\b/, file + ' 把 stepper 展开给了自己的面板，应传 steps');
  }
});

test('日期起止用基础模块的 DateFilter，财务里不手写“开始日期 至 结束日期”两个框', () => {
  for (const [file, text] of webSources()) {
    assert.doesNotMatch(text, /aria-label="(开始|结束)日期"/, file + ' 自己写了日期起止框');
    assert.doesNotMatch(text, /type="date"[^<]*\/>\s*至\s*<input/, file + ' 自己写了日期起止框');
  }
  for (const file of ['ledger/AuditTab.tsx', 'parties/StatementTab.tsx'])
    assert.match(readFileSync(WEB + file, 'utf8'), /<DateFilter\b/, file + ' 的日期起止应该用 DateFilter');
});

test('叫法只定义一处：匹配状态、票据状态和类型、冲销状态、应收应付的字眼', () => {
  const once: [RegExp, string][] = [
    [/'未匹配'/, 'cash/shared.ts'],
    [/'背书转让'/, 'cash/shared.ts'],
    [/'应收票据'/, 'cash/shared.ts'],
    [/'已发给对方'/, 'parties/StatementTab.tsx'],
    [/kind === 'receivable' \? '应收' : '应付'/, 'parties/shared.ts'],
    [/['>]已冲销['<]/, 'labels.ts'],
  ];
  for (const [pattern, owner] of once) {
    const found = webSources()
      .filter(([, text]) => pattern.test(text))
      .map(([file]) => file);
    assert.deepEqual(found, [owner], String(pattern));
  }
});

test('叫法表照旧给出中文：票据、匹配、冲销', () => {
  assert.equal(noteStatusName('held'), '持有中');
  assert.equal(noteStatusName('cancelled'), '已作废');
  assert.equal(noteStatusName('虚构状态'), '虚构状态');
  assert.deepEqual(
    noteStates.map(([k]) => k),
    ['endorsed', 'discounted', 'matured', 'returned'],
  );
  assert.equal(noteKind({ kind: 'payable' }), '应付票据');
  assert.equal(bankMatchName(null), '未匹配');
  assert.equal(bankMatchName(7), '已匹配');
  assert.equal(reversalStateName('reversal'), '红字冲销');
  assert.equal(reversalStateName(null), undefined);
});
