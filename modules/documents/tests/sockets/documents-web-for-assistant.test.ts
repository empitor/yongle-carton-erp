// 插座 documentsWebForAssistant 的验收测试（插座在 modules/documents/web/sockets/documents-web-for-assistant.ts）：只经 modules/documents/web/index.ts 拿插座值。
// 助手交付导出文件：下载、核对校验值、存好了才回执；文件卡片。替身 fetch，虚构文件。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { json, signedIn, stubBrowser } from '../../../../tests/support/browser-fixture.js';
import { documentsWebForAssistant } from '../../web/index.js';

const bytes = new TextEncoder().encode('虚构送货单内容');
const sha256 = createHash('sha256').update(bytes).digest('hex');
const file = { url: '/api/documents/0a1b2c3d-0000-4000-8000-000000000001/file', sha256, filename: '虚构送货单.docx', exportId: 'e-1' };

function stubExport() {
  return stubBrowser((url) => {
    if (url.endsWith('/api/auth/state')) return signedIn();
    if (url.endsWith('/file')) return new Response(bytes, { status: 200, headers: { 'Content-Type': 'application/octet-stream' } });
    return json(200, { ok: true });
  });
}

test('交付导出文件：下载、核对校验值、存好了再回执，回执带校验值', async () => {
  const browser = stubExport();
  try {
    const saved: string[] = [];
    await documentsWebForAssistant.deliverBusinessFile(file, async (_bytes, type, filename) => {
      saved.push(type + ' ' + filename);
    });
    assert.deepEqual(saved, ['application/octet-stream 虚构送货单.docx']);
    const receipt = browser.calls.find((c) => c.url.endsWith('/api/documents/e-1/complete'));
    assert.ok(receipt, '存好后回执 POST /api/documents/<导出编号>/complete');
    assert.deepEqual(JSON.parse(String(receipt.init?.body)), { sha256 });
  } finally {
    browser.restore();
  }
});

test('交付导出文件：地址不对、校验值对不上、没存成都不回执', async () => {
  const browser = stubExport();
  try {
    const never = async () => assert.fail('不该保存');
    await assert.rejects(documentsWebForAssistant.deliverBusinessFile({ ...file, url: '/api/orders/1' }, never), /下载地址无效/);
    await assert.rejects(documentsWebForAssistant.deliverBusinessFile({ ...file, sha256: '0'.repeat(64) }, never), /文件校验失败，未修改业务状态/);
    await assert.rejects(
      documentsWebForAssistant.deliverBusinessFile(file, async () => {
        throw new Error('虚构的保存失败');
      }),
      /虚构的保存失败/,
    );
    assert.equal(browser.calls.filter((c) => c.url.endsWith('/complete')).length, 0);
  } finally {
    browser.restore();
  }
});

test('文件卡片：文件名、存好后单据怎么变、保存按钮', () => {
  const html = renderToStaticMarkup(
    h(documentsWebForAssistant.ExportFileCard, { file: { ...file, markOrdered: false, markShipped: true } }),
  );
  assert.match(html, /虚构送货单\.docx/);
  assert.match(html, /文件存好后出库、扣成品库存，送货单变“送货中”/);
  assert.match(html, /<button/);
});

test('认导出文件：页面要的几项都在才认，别的键原样留着', () => {
  const full = { ...file, markOrdered: true, markShipped: false, businessStatus: '待到货' };
  assert.deepEqual(documentsWebForAssistant.exportedFile.parse(full), full);
  assert.equal(documentsWebForAssistant.exportedFile.safeParse({ ...file, markOrdered: true }).success, false, '少了 markShipped');
  assert.equal(documentsWebForAssistant.exportedFile.safeParse({ ...full, sha256: 1 }).success, false, '校验值不是文字');
});
