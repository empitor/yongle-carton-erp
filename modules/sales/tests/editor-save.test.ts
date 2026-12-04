// 客户、产品、订单编辑窗保存的版本校验与防重复提交（modules/sales/web/editor-api.ts）。不开浏览器，fetch 换成替身。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { saveCustomer, saveOrder, saveProduct } from '../web/editor-api.js';
import { json, signedIn, stubBrowser } from '../../../tests/support/browser-fixture.js';

const versionOf = (body: unknown) =>
  typeof body === 'object' && body !== null && 'version' in body ? body.version : undefined;

function secondVersionServer() {
  const sent: unknown[] = [];
  const browser = stubBrowser((url, init) => {
    if (url === '/api/auth/state') return signedIn();
    const body: unknown = JSON.parse(String(init?.body));
    sent.push(body);
    return versionOf(body) === 2 ? json(200, body) : json(409, { message: '记录已被其他页面修改，请刷新后重试' });
  });
  const requests = () => browser.calls.filter((c) => c.url !== '/api/auth/state').map((c) => [c.init?.method, c.url]);
  return { sent, requests, restore: browser.restore };
}

test('编辑窗开着时别人改了同一条：拿打开时的表单保存，带的是打开时的版本，回 409', async () => {
  const server = secondVersionServer();
  try {
    const customer = { id: 7, version: 1, name: '虚构客户', contact: '', phone: '', address: '', notes: '' };
    const product = { id: 8, version: 1, name: '虚构纸箱', length: 300, width: 200, height: 100, priceCents: 0 };
    await assert.rejects(saveCustomer(customer.id, { ...customer, name: '我改的客户' }), { status: 409 });
    await assert.rejects(saveProduct(product.id, { ...product, name: '我改的纸箱' }), { status: 409 });
    assert.deepEqual(server.requests(), [
      ['PUT', '/api/customers/7'],
      ['PUT', '/api/products/8'],
    ]);
    assert.deepEqual(server.sent.map(versionOf), [1, 1]);
  } finally {
    server.restore();
  }
});

test('订单编辑窗开着时别人改了同一张：拿打开时的表单保存，带的是打开时的版本，回 409', async () => {
  const server = secondVersionServer();
  try {
    const order = {
      version: 1,
      customerId: 3,
      orderDate: '2026-11-13',
      deliveryDate: '2026-11-20',
      status: '待确认' as const,
      lines: [{ productId: 8, productName: '虚构纸箱', quantity: 100, unitPriceCents: 150 }],
    };
    await assert.rejects(saveOrder(5, { ...order, notes: '我改的备注' }, 'fictional-request'), { status: 409 });
    assert.deepEqual(server.requests(), [['PUT', '/api/orders/5']]);
    assert.deepEqual(server.sent.map(versionOf), [1]);
  } finally {
    server.restore();
  }
});

test('订单编辑窗新建订单带上防重复请求号：同一个窗口再点一次保存（上次没回来）带的是同一个请求号；改已有订单不带', async () => {
  const server = secondVersionServer();
  try {
    const order = {
      customerId: 3,
      orderDate: '2026-11-13',
      deliveryDate: '2026-11-20',
      status: '待确认' as const,
      lines: [{ productId: 8, productName: '虚构纸箱', quantity: 100, unitPriceCents: 150 }],
    };
    const requestId = '6f1c2b0e-7d3a-4c8e-9b1f-2a3d4e5f6a7b';
    for (let i = 0; i < 2; i++) await assert.rejects(saveOrder(undefined, order, requestId), { status: 409 });
    await assert.rejects(saveOrder(5, { ...order, version: 1 }, requestId), { status: 409 });
    assert.deepEqual(server.requests(), [['POST', '/api/orders'], ['POST', '/api/orders'], ['PUT', '/api/orders/5']]);
    const requestOf = (body: unknown) => (typeof body === 'object' && body !== null && 'requestId' in body ? body.requestId : undefined);
    assert.deepEqual(server.sent.map(requestOf), [requestId, requestId, undefined]);
  } finally {
    server.restore();
  }
});
