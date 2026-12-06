// 插座 flowDocuments 的验收测试（插座在 modules/flow/web/sockets/flow-documents.ts）：只经 modules/flow/web/index.ts 拿插座值。
// 单据的读、建、改、核对和确认（核对期间被改过时换成最新的再报一句），单据的几句叫法、状态颜色，数据管理改单据用的几样。替身 fetch，虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { json, signedIn, stubBrowser } from '../../../../tests/support/browser-fixture.js';
import { flowViewSchema, type FlowPreview } from '../../shared/index.js';
import { flowDocuments } from '../../web/index.js';

const doc = flowViewSchema('arrival').parse({
  id: 7,
  number: 'DH-虚构-7',
  status: 'draft',
  version: 2,
  actorName: '虚构经办人',
  createdAt: '2026-11-01T02:00:00.000Z',
  updatedAt: '2026-11-01T02:00:00.000Z',
  archived: false,
  kind: 'arrival',
  date: '2026-11-01',
  supplierId: 3,
  reference: 'SD-虚构-1',
  lines: [{ item: { name: '虚构E三层' }, quantity: '100' }],
});
const preview = (digest: string): FlowPreview => ({
  changes: [],
  warnings: [],
  lines: [],
  document: doc,
  previewDigest: digest,
  sourceHash: null,
});
const parsed = (body: unknown): unknown => (body ? JSON.parse(String(body)) : undefined);
/** 除登录状态以外发出的请求：方法、地址、正文 */
const sent = (calls: readonly { url: string; init?: RequestInit }[]) =>
  calls
    .filter((c) => !c.url.endsWith('/api/auth/state'))
    .map((c) => [c.init?.method ?? 'GET', c.url, parsed(c.init?.body)]);

test('读、建、改、取核对内容：地址、方法和正文', async () => {
  const browser = stubBrowser((url) => (url.endsWith('/api/auth/state') ? signedIn() : json(200, doc)));
  try {
    const task = { requestId: 'req-虚构', date: '2026-12-01', productId: 3, quantity: '100' };
    await flowDocuments.readFlow(7);
    await flowDocuments.createFlow('task', task);
    await flowDocuments.updateFlow(7, { ...task, version: 2 });
    await flowDocuments.previewFlow(7);
    assert.deepEqual(sent(browser.calls), [
      ['GET', '/api/flow/7', undefined],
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
    await flowDocuments.confirmPreview(shown, () => {});
    await flowDocuments.confirmPreview(shown, () => {});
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
      flowDocuments.confirmPreview(preview('digest-1'), (next) => {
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

test('叫法和颜色：确认以后的一句、能不能更正、更正按钮、说明存完的一句、状态颜色', () => {
  assert.match(flowDocuments.confirmedMessage('delivery'), /已出库/);
  assert.match(flowDocuments.confirmedMessage('arrival'), /已核对入库/);
  assert.equal(flowDocuments.isCorrectable('arrival'), true);
  assert.equal(flowDocuments.isCorrectable('task'), false);
  assert.equal(flowDocuments.correctLabel('delivery'), '更正送货单');
  assert.equal(flowDocuments.infoSavedMessage('production', { number: 'WG-虚构-1', changed: true }), '完工单 WG-虚构-1 已保存，库存没有变。');
  assert.equal(flowDocuments.infoSavedMessage('arrival', { number: 'DH-虚构-1', changed: false }), '内容没有变化。');
  assert.equal(flowDocuments.statusTone('已入库'), 'success');
  assert.equal(flowDocuments.statusTone('已撤销'), 'danger');
});

test('数据管理改单据用的：换了客户厂区清空、没换不动；存的状态四种；待核对和已确认按单据种类叫；引用单据和原件的栏目', () => {
  const { deliverySites, flowStates, pendingLabels, storedFlowStatusName, references } = flowDocuments.dataManagement;
  assert.deepEqual(deliverySites.changeCustomer(1, 2), { siteId: null });
  assert.deepEqual(deliverySites.changeCustomer(1, 1), {});
  assert.deepEqual(Object.keys(flowStates).sort(), ['cancelled', 'confirmed', 'draft', 'reversed']);
  assert.equal(pendingLabels.delivery, '待送货');
  assert.equal(storedFlowStatusName('delivery', 'draft'), '待送货');
  assert.equal(storedFlowStatusName('delivery', 'confirmed'), '已出库');
  assert.equal(storedFlowStatusName('arrival', 'reversed'), '已撤销');
  assert.equal(references.taskId.table, 'flow_documents');
  assert.equal(references.sourceId.table, 'flow_sources');
});
