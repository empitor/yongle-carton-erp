// 可搜索下拉（modules/core/web/Combobox.tsx）列表里画哪些项、打开时指着哪一项（modules/core/web/combobox-matches.ts）：
// 没打字时指着当前选中的那项（没选或选的不在选项里就第一项），当前值排在 50 条以后也画得出来；打了字指着第一条匹配。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { comboMatches } from '../web/combobox-matches.js';

const options = (n: number) => Array.from({ length: n }, (_, i) => ({ value: String(i + 1), label: '虚构产品' + (i + 1) }));

test('没选值时指着第一项', () => {
  const r = comboMatches(options(30), '', '');
  assert.equal(r.start, 0);
  assert.equal(r.matches.length, 30);
  assert.deepEqual([r.before, r.after], [0, 0]);
});

test('选的值不在选项里（被删、还没读到）时指着第一项', () => {
  assert.equal(comboMatches(options(30), '', '99').start, 0);
});

test('没打字时指着当前选中的那项', () => {
  const r = comboMatches(options(30), '', '21');
  assert.equal(r.start, 20);
  assert.equal(r.matches[r.start].value, '21');
});

test('打了字指着第一条匹配，哪怕当前值也在匹配里', () => {
  const r = comboMatches(options(30), '虚构产品2', '25');
  assert.equal(r.matches[0].label, '虚构产品2');
  assert.equal(r.start, 0);
});

test('当前值排在 50 条以后：画以它为中间的 50 条，前后各还有几项', () => {
  const r = comboMatches(options(200), '', '121');
  assert.equal(r.matches.length, 50);
  assert.equal(r.matches[r.start].value, '121');
  assert.deepEqual([r.before, r.after], [95, 55]);
});

test('当前值在最后几条：画最后 50 条，后面不剩', () => {
  const r = comboMatches(options(200), '', '191');
  assert.equal(r.matches.length, 50);
  assert.equal(r.matches[r.start].value, '191');
  assert.deepEqual([r.before, r.after], [150, 0]);
});

test('当前值在前 50 条：照旧画前 50 条', () => {
  const r = comboMatches(options(200), '', '50');
  assert.deepEqual([r.before, r.after, r.start], [0, 150, 49]);
});

test('打字也按 keywords 筛：数据管理把往来单位现在的名称、供应方放进 keywords，改名后打新名称搜到的旧单据不会又被筛掉', () => {
  const list = [
    { value: '1', label: 'ZX-001', hint: '虚构旧客户名', keywords: '虚构新客户名 虚构供应方' },
    { value: '2', label: 'ZX-002', hint: '虚构别家客户' },
  ];
  for (const q of ['新客户', '旧客户', '供应方']) assert.deepEqual(comboMatches(list, q, '').matches.map((o) => o.value), ['1'], q);
});
