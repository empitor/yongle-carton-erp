// 财务页面上的税率，和补扫认税率同一套（modules/finance/shared 的 financeTaxRateReady、documentTaxRate）：
// 单张补税率按这一行税率从哪来预填，认不出的不预填（modules/finance/web/flow/ResolveTax.tsx 的 resolveLine）；
// 来源单据详情的税率财务认得出的一律带 %，认不出的标出来，单价去尾零、表头带单位（modules/finance/web/SourceDetail.tsx）。纯函数和渲染成 HTML，虚构数据。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import '../../../shared/business-pages/index.js';
import { noTaxMarks, resolveLine } from '../web/flow/ResolveTax.js';
import { SourceDetail } from '../web/SourceDetail.js';
import { readSourceDetail, type SourceLine, type SourceRow } from '../web/source-detail-view.js';

/** 补税率表的一行：金额 100、口径含税，税率 rate、从 source 来 */
const fill = (rate: string, source: string | null) => resolveLine({ exact: '100', rate, mode: '含税' }, source);
const filled = (rate: string) => ({ line: { exact: '100', rate, mode: '含税' }, amount: '100.00', rateHint: '', modeHint: '' });
/** 框里空着；原来写了的，格子下面和单据明细的税率格同一个说法“没认出来：…” */
const empty = (original: string) => ({
  line: { exact: '100', rate: '', mode: '含税' }, amount: '100.00', rateHint: original ? '没认出来：' + original : '', modeHint: '',
});

test('单张补税率：单据抄来的税率财务认得出才填；认不出的（没带 % 的 0.13、三位小数、13个点、老快照里的全角和带空格的）框里空着，原来写的放在格子下面', () => {
  for (const [rate, shown] of [['13', '13'], ['13%', '13'], ['0.5%', '0.5'], ['13.50', '13.50'], ['0', '0']])
    assert.deepEqual(fill(rate, 'line'), filled(shown), rate);
  for (const rate of ['0.13', '13.125', '13个点', '１３％', '13 %', ' 0.13 ']) assert.deepEqual(fill(rate, 'line'), empty(rate.trim()), rate);
  assert.deepEqual(fill('', null), empty(''));
  // 缺价格的没有补过的财务行，取单据明细上的（来源就是单据）：认不出的口径（带“口径：”的原话）也空着让人选
  const docLine: SourceLine = { taxRate: '0.13', taxMode: '口径：含税价' };
  assert.deepEqual(resolveLine(docLine, 'line'), {
    line: { exact: '', rate: '', mode: '' }, amount: '', rateHint: '没认出来：0.13', modeHint: '没认出来：含税价',
  });
});

test('单张补税率：口径认不出（带“口径：”的原话、升级前的旧写法）时空着让人选，下面写出原来写的是什么（不带“口径：”这个前缀）；没写、“未明确”、旧写法“不含税”不写', () => {
  const row = (mode: string) => {
    const r = resolveLine({ exact: '100', rate: '13', mode }, 'line');
    return [r.line.mode, r.modeHint];
  };
  assert.deepEqual(row('口径：含税价'), ['', '没认出来：含税价']);
  assert.deepEqual(row('含税价'), ['', '没认出来：含税价']);
  for (const [mode, picked] of [['', ''], ['未明确', ''], ['不含税', '未税'], ['含税', '含税'], ['未税', '未税']])
    assert.deepEqual(row(mode), [picked, ''], mode);
});

test('单张补税率的金额框：显示去掉末尾多余的 0、至少两位小数；人没改就照原来的精确金额提交，补完的金额一分不变', () => {
  const cases = [['5475.0000000', '5475.00'], ['27.9000000', '27.90'], ['12.3450000', '12.345'], ['12.3456789', '12.3456789'], ['0', '0.00'], ['', '']];
  for (const [exact, shown] of cases) {
    const r = resolveLine({ exact, rate: '13', mode: '含税' }, 'line');
    assert.equal(r.amount, shown, '框里显示 ' + exact);
    assert.equal(r.line.exact, exact, '提交的仍是精确金额 ' + exact);
  }
});

test('单张补税率：往来单位默认的税率照往来条款认（0.5 就是 0.5%、最多六位小数），和补扫、批量补一个说法；往来条款也不收的才空着', () => {
  for (const [rate, shown] of [['0.5', '0.5'], ['13.123456', '13.123456'], ['6%', '6']]) assert.deepEqual(fill(rate, 'party'), filled(shown), rate);
  assert.deepEqual(fill('13.1234567', 'party'), empty('13.1234567'));
  // 补税率窗口从快照里读得到每行税率从哪来
  const detail = readSourceDetail({ financialLines: [{ exact: '100', rate: '0.5', mode: '含税' }], taxSource: [{ rate: 'party', mode: 'line' }] });
  assert.deepEqual(detail.taxSource, [{ rate: 'party', mode: 'line' }]);
});

test('单张补税率的无税标记：点“填成无税 / 不开票”全标上；人再改某行的税率或口径，那行取消，改金额不取消', () => {
  const all = noTaxMarks([false, false], 'all');
  assert.deepEqual(all, [true, true]);
  assert.deepEqual(noTaxMarks(all, { line: 1, patch: { rate: '13' } }), [true, false]);
  assert.deepEqual(noTaxMarks(all, { line: 0, patch: { mode: '含税' } }), [false, true]);
  assert.deepEqual(noTaxMarks(all, { line: 0, patch: { exact: '5' } }), [true, true]);
});

/** 月度台账一行：一张送货单，明细按 lines 给 */
const sourceRow = (lines: SourceLine[]): SourceRow => ({
  metric: 'theoreticalIncome',
  id: 1,
  date: '2026-10-20',
  source_month: '2026-10',
  source_id: '1',
  number: 'FICT-1',
  party: '虚构客户',
  amount: 1000,
  detail: { doc: { lines } },
  status: 'info_pending',
  due_date: null,
  paid: 0,
  missing_tax: 1,
  missing_quantity: 0,
});
/** 单据明细表里品名是 name 的那一行的税率格（口径小字之前） */
function rateCell(html: string, name: string) {
  const row = html.split('<tr>').find((r) => r.startsWith('<td>' + name + '</td>'));
  assert.ok(row, '单据明细里没有“' + name + '”这一行');
  return (row.split('<td>').at(-1) ?? '').replace(/<small>[\s\S]*$/, '');
}

test('财务来源详情的税率和补扫同一套认法：认得出的一律带 %，认不出的原话照写并标出没认出来，没写的写“税率未填”', () => {
  const cases: [string | undefined, string][] = [
    ['13', '13%'],
    ['1.5', '1.5%'],
    ['0.5%', '0.5%'],
    ['13%', '13%'],
    ['0.13', '<span class="fb-warn">没认出来：0.13</span>'],
    ['13个点', '<span class="fb-warn">没认出来：13个点</span>'],
    // 升级前抄进快照的全角、带空格的写法：财务记待补税率，详情也照实写没认出来
    ['１３％', '<span class="fb-warn">没认出来：１３％</span>'],
    ['13 %', '<span class="fb-warn">没认出来：13 %</span>'],
    [undefined, '<span class="fb-warn">税率未填</span>'],
  ];
  const lines = cases.map(([taxRate], i) => ({ productName: '虚构纸箱' + i, quantity: '1', unit: '只', unitPriceExact: '1.0000', taxRate, taxMode: '含税' }));
  const html = renderToStaticMarkup(h(SourceDetail, { row: sourceRow(lines) }));
  cases.forEach(([taxRate, shown], i) => assert.equal(rateCell(html, '虚构纸箱' + i), shown, String(taxRate)));
});

test('财务来源详情的单价：表头写“单价（元）”，精确价和原单价都去尾零（2.7600 写 2.76），都没有写“—”', () => {
  const lines: SourceLine[] = [
    { productName: '虚构纸板A', quantity: '1100', unit: '张', unitPrice: '2.7600' },
    { productName: '虚构纸板B', quantity: '1', unit: '张', unitPriceExact: '2.5000', unitPrice: '2.5' },
    { productName: '虚构纸板C', quantity: '1', unit: '张' },
  ];
  const html = renderToStaticMarkup(h(SourceDetail, { row: sourceRow(lines) }));
  assert.match(html, /<th class="num">单价（元）<\/th>/);
  /** 品名是 name 的那一行的单价格（第二个数字格） */
  const priceCell = (name: string) =>
    html.split('<tr>').find((r) => r.startsWith('<td>' + name + '</td>'))?.split('<td class="num">')[2]?.split('</td>')[0];
  assert.equal(priceCell('虚构纸板A'), '2.76');
  assert.equal(priceCell('虚构纸板B'), '2.50');
  assert.equal(priceCell('虚构纸板C'), '—');
});
