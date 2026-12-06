// 插座 flowWebForImport 的验收测试（插座在 modules/flow/web/sockets/flow-web-for-import.ts）：只经 modules/flow/web/index.ts 拿插座值。
// 收件箱到货单要的：单据的读、建、改、核对和确认（核对期间被改过时换成最新的再报一句），确认以后的一句。替身 fetch，虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { json, signedIn, stubBrowser } from '../../../../tests/support/browser-fixture.js';
import type { FlowPreview } from '../../shared/index.js';
import { flowWebForImport } from '../../web/index.js';
import { arrivalDoc as doc, checkReadFlow, sent } from './shared-documents-checks.js';

const preview = (digest: string): FlowPreview => ({
  changes: [],
  warnings: [],
  lines: [],
  document: doc,
  previewDigest: digest,
  sourceHash: null,
});

test('读一张单据', async () => {
  await checkReadFlow(flowWebForImport.readFlow);
});

test('建、改、取核对内容：地址、方法和正文', async () => {
  const browser = stubBrowser((url) => (url.endsWith('/api/auth/state') ? signedIn() : json(200, doc)));
  try {
    const task = { requestId: 'req-虚构', date: '2026-12-01', productId: 3, quantity: '100' };
    await flowWebForImport.createFlow('task', task);
    await flowWebForImport.updateFlow(7, { ...task, version: 2 });
    await flowWebForImport.previewFlow(7);
    assert.deepEqual(sent(browser.calls), [
      ['POST', '/api/flow/task', task],
      ['PUT', '/api/flow/7', { ...task, version: 2 }],
      ['POST', '/api/flow/7/preview', {}],
    ]);
  } finally {
    browser.restore();
  }
});

test('确认：带核对摘要和请求号，没办成再点沿用同一个请求号', async () => {
  const browser = stubBrowser((url) => (url.endsWith('/api/auth/state') ? signedIn() : json(200, doc)));
  try {
    const shown: FlowPreview & { requestId?: string } = preview('digest-1');
    await flowWebForImport.confirmPreview(shown, () => {});
    await flowWebForImport.confirmPreview(shown, () => {});
    const [first, second] = sent(browser.calls);
    assert.equal(first[1], '/api/flow/7/confirm');
    assert.deepEqual(first[2], { previewDigest: 'digest-1', requestId: shown.requestId, acknowledged: true });
    assert.ok(shown.requestId);
    assert.deepEqual(second, first);
  } finally {
    browser.restore();
  }
});

test('确认时核对内容变了：最新的交给 reloaded，再报一句请人再看一遍', async () => {
  const browser = stubBrowser((url) =>
    url.endsWith('/api/auth/state')
      ? signedIn()
      : url.endsWith('/confirm')
        ? json(409, { message: '核对内容变了', code: 'preview-changed' })
        : json(200, preview('digest-2')),
  );
  try {
    const reloaded: FlowPreview[] = [];
    await assert.rejects(
      flowWebForImport.confirmPreview(preview('digest-1'), (next) => {
        reloaded.push(next);
      }),
      /请再看一遍再确认/,
    );
    assert.deepEqual(
      reloaded.map((p) => p.previewDigest),
      ['digest-2'],
    );
  } finally {
    browser.restore();
  }
});

test('确认以后的一句：送货是已出库，到货是已核对入库', () => {
  assert.match(flowWebForImport.confirmedMessage('delivery'), /已出库/);
  assert.match(flowWebForImport.confirmedMessage('arrival'), /已核对入库/);
});
