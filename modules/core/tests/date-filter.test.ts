// 日期范围筛选（modules/core/web/DateFilter.tsx）：必须有起止的页面（如财务对账单）下拉里不给“全部日期”。虚构数据。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import DateFilter from '../web/DateFilter.js';

const render = (bounded?: boolean) =>
  renderToStaticMarkup(
    h(DateFilter, { label: '虚构日期', preset: 'custom', start: '2026-12-01', end: '2026-12-05', change: () => {}, bounded }),
  );

test('平常下拉里有“全部日期”，bounded 时没有，别的档位和自定义的两个日期框照旧', () => {
  assert.match(render(), /全部日期/);
  const html = render(true);
  assert.doesNotMatch(html, /全部日期/);
  assert.match(html, /最近一个月/);
  assert.match(html, /自定义/);
  assert.match(html, /aria-label="虚构日期开始"/);
  assert.match(html, /aria-label="虚构日期结束"/);
});
