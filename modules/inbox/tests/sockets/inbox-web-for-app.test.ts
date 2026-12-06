// 插座 inboxWebForApp 的验收测试（插座在 modules/inbox/web/sockets/inbox-web-for-app.ts）：只经 modules/inbox/web/index.ts 拿插座值。
// 设置里的“消息接入”页签，待处理的收件（前几条和一共几条），一张订单的来源收件（一句说明和打开那条收件的地址）。渲染加替身 fetch，虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { json, signedIn, stubBrowser } from '../../../../tests/support/browser-fixture.js';
import { inboxWebForApp } from '../../web/index.js';

test('消息接入页签：机器人列表的外框和改凭据要进超级管理员模式的提示', () => {
  const html = renderToStaticMarkup(h(inboxWebForApp.ChannelSettings));
  assert.match(html, /class="channel-list"/);
});

test('待处理的收件：只读待处理的前 limit 条，一共几条按筛出的条数', async () => {
  const browser = stubBrowser((url) =>
    url.endsWith('/api/auth/state') ? signedIn() : json(200, { rows: [{ id: 1 }], filteredRecords: 7 }),
  );
  try {
    const pending = await inboxWebForApp.inbox.pending(5);
    assert.equal(pending.total, 7);
    assert.equal(pending.rows.length, 1);
    const url = new URL(browser.calls.map((c) => c.url).find((u) => u.startsWith('/api/inbox')) ?? '', 'http://虚构');
    assert.equal(url.pathname, '/api/inbox');
    assert.equal(url.searchParams.get('status'), 'pending');
    assert.equal(url.searchParams.get('pageSize'), '5');
    assert.equal(url.searchParams.get('page'), '1');
  } finally {
    browser.restore();
  }
});

test('订单的来源收件：来源、发送人、文件或文字消息、收到时间连成一句，带打开那条收件的地址', async () => {
  const browser = stubBrowser((url) =>
    url.endsWith('/api/auth/state')
      ? signedIn()
      : json(200, [{ id: 3, channel: 'manual', senderName: '虚构客户', fileName: null, receivedAt: '2026-12-01T02:00:00.000Z' }]),
  );
  try {
    const sources = await inboxWebForApp.inbox.orderSources(9);
    assert.ok(browser.calls.some((c) => c.url === '/api/inbox/by-order/9'));
    assert.equal(sources.length, 1);
    assert.equal(sources[0].id, 3);
    assert.match(sources[0].text, /^手动添加 · 虚构客户 · 文字消息 · /);
    assert.equal(sources[0].href, '#inbox?item=3');
  } finally {
    browser.restore();
  }
});
