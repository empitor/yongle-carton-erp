// 插座 importWebForApp 的验收测试（插座在 modules/import/web/sockets/import-web-for-app.ts）：只经 modules/import/web/index.ts 拿插座值。
// 还要人处理的识别文件和一句状态、识别文件的归档和永久删除、明细单价的写法、安卓 App 分享进来的文件（没登录时登录页说一句）。替身 fetch，虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { json, signedIn, stubBrowser } from '../../../../tests/support/browser-fixture.js';
import { importWebForApp } from '../../web/index.js';

const file = { id: 'w2', fileName: '虚构送货单.jpg', createdAt: '2026-12-01T02:00:00.000Z' };
const parsed = (body: unknown): unknown => JSON.parse(String(body));

test('还要人处理的识别文件：已入库的到货文件不算；一句状态，有正在进行的识别先说它', async () => {
  const browser = stubBrowser((url) =>
    url.endsWith('/api/auth/state')
      ? signedIn()
      : json(200, {
          csrfToken: 'ai-token-fake',
          workspaces: [
            { ...file, id: 'w1', mode: 'arrival', arrivalStatus: 'confirmed' },
            { ...file, mode: 'arrival', arrivalStatus: 'failed' },
          ],
        }),
  );
  try {
    const open = await importWebForApp.aiFiles.open();
    assert.deepEqual(
      open.map((w) => w.id),
      ['w2'],
    );
  } finally {
    browser.restore();
  }
  assert.equal(importWebForApp.aiFiles.note({ ...file, mode: 'arrival', arrivalStatus: 'failed' }), '识别失败，可重试');
  assert.equal(importWebForApp.aiFiles.note({ ...file, mode: 'arrival' }, '正在识别第 1 页'), '正在识别第 1 页');
});

test('识别文件归档走批量办理、永久删除走删除，都带识别文件的页面凭证', async () => {
  const browser = stubBrowser((url) => (url.endsWith('/api/auth/state') ? signedIn() : json(200, { results: [] })));
  try {
    const items = [{ id: 'w1', version: 2 }];
    await importWebForApp.workspaceFiles.change('archive', items, 'ai-token-fake');
    await importWebForApp.workspaceFiles.change('delete', items, 'ai-token-fake');
    const sent = browser.calls.filter((c) => c.init?.method === 'POST');
    assert.deepEqual(
      sent.map((c) => [c.url, new Headers(c.init?.headers).get('X-ERP-AI-Token'), parsed(c.init?.body)]),
      [
        ['/api/ai/imports/batch', 'ai-token-fake', { action: 'archive', acknowledged: true, items }],
        ['/api/ai/imports/delete-many', 'ai-token-fake', { items }],
      ],
    );
  } finally {
    browser.restore();
  }
});

test('安卓 App 的分享：不认识的消息不收；没登录时收下这批，登录页说收到几份', () => {
  const replies: unknown[] = [];
  const send = (reply: unknown) => replies.push(reply);
  assert.equal(importWebForApp.receiveAppShare({ type: 'hello' }, send), false);
  const offer = { type: 'share-offer', shareId: 's1', files: [{ name: '虚构.jpg', mime: 'image/jpeg', size: 10 }] };
  assert.equal(importWebForApp.receiveAppShare(offer, send), true);
  assert.deepEqual(replies, []);
  let note: string | null = null;
  function LoginNote() {
    note = importWebForApp.useAppShareAccount(null);
    return null;
  }
  renderToStaticMarkup(h(LoginNote));
  assert.equal(note, '收到 1 份分享的文件，进入系统后传进 AI 导入');
});

test('明细单价的写法（助手订单任务卡用，和导入预览同一个）：精确单价优先，只有分的按分换成元，都没有写“待定”', () => {
  assert.equal(importWebForApp.linePrice({ unitPriceExact: '1.2000' }), '1.20');
  assert.equal(importWebForApp.linePrice({ unitPriceCents: 123 }), '1.23');
  assert.equal(importWebForApp.linePrice({}), '待定');
});
