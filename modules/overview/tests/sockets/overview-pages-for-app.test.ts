// 插座 overviewPagesForApp 的验收测试（插座在 modules/overview/web/sockets/overview-pages-for-app.ts）：只经 modules/overview/web/pages.ts 拿插座值。
// 装配按需加载的今日页，关联记录窗，详情里的关联段（单据本身放在中间）。只渲染，不连服务，虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { overviewPagesForApp } from '../../web/pages.js';

test('今日页：能画出来', () => {
  Object.defineProperty(globalThis, 'location', { value: { hash: '#dashboard' }, configurable: true });
  try {
    assert.match(renderToStaticMarkup(h(overviewPagesForApp.DashboardPage)), /今日/);
  } finally {
    Reflect.deleteProperty(globalThis, 'location');
  }
});

test('关联记录窗：标题和是哪条记录', () => {
  const html = renderToStaticMarkup(
    h(overviewPagesForApp.RecordContext, { module: 'orders', id: 1, label: 'DD-虚构-1', close: () => {} }),
  );
  assert.match(html, /关联记录与修改历史/);
  assert.match(html, /DD-虚构-1/);
});

test('详情里的关联段：单据本身放在中间', () => {
  const html = renderToStaticMarkup(
    h(
      overviewPagesForApp.RelatedBusiness,
      {
        entity: 'purchases',
        row: { id: 1 },
        related: { data: null, plan: null, error: '', canEdit: false },
      },
      '虚构采购单正文',
    ),
  );
  assert.match(html, /虚构采购单正文/);
});
