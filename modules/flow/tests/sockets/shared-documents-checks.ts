// 几家前端插座都有的（形状在 modules/flow/web/sockets/shared-documents.ts）怎么验：各插座的验收测试把自己的成员传进来，
// 每家都按同一套断言跑一遍。替身 fetch，虚构数据。
import assert from 'node:assert/strict';
import { json, signedIn, stubBrowser } from '../../../../tests/support/browser-fixture.js';
import { flowViewSchema } from '../../shared/index.js';
import type { flowWebForOverview } from '../../web/index.js';

/** 一张还没核对的虚构到货单 */
export const arrivalDoc = flowViewSchema('arrival').parse({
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

const parsed = (body: unknown): unknown => (body ? JSON.parse(String(body)) : undefined);
/** 除登录状态以外发出的请求：方法、地址、正文 */
export const sent = (calls: readonly { url: string; init?: RequestInit }[]) =>
  calls
    .filter((c) => !c.url.endsWith('/api/auth/state'))
    .map((c) => [c.init?.method ?? 'GET', c.url, parsed(c.init?.body)]);

/** 读一张单据：GET /api/flow/:id，回的就是单据 */
export async function checkReadFlow(readFlow: (typeof flowWebForOverview)['readFlow']) {
  const browser = stubBrowser((url) => (url.endsWith('/api/auth/state') ? signedIn() : json(200, arrivalDoc)));
  try {
    const read = await readFlow(7);
    assert.equal(read.number, 'DH-虚构-7');
    assert.deepEqual(sent(browser.calls), [['GET', '/api/flow/7', undefined]]);
  } finally {
    browser.restore();
  }
}
