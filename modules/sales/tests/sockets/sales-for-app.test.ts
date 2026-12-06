// 插座 salesForApp：客户产品订单交给装配的两组地址（档案和订单、产品唛头）和收件箱从收件新建订单用的新建订单。
// 重写客户产品订单时靠这些测试判断插座有没有接对。在随机端口起只挂这两组地址的服务，虚构数据，只用内存库。
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import express from 'express';
import { z } from 'zod';
import type { RequestAuth, Store } from '../../../core/server/index.js';
import { salesForApp } from '../../server/index.js';
import { actor } from '../../../../tests/support/actor-fixture.js';
import { businessBase } from '../../../../tests/support/business-base-fixture.js';
import { listen } from '../../../../tests/support/http-fixture.js';

/** 能改业务的虚构账号 */
const editor = actor;
const named = z.array(z.object({ name: z.string() }).loose());
const files = z.array(z.object({ fileName: z.string() }).loose());
/** 认谁都是 editor 的登录（凭证由装配统一查，这里不查） */
const auth: RequestAuth = {
  csrf: 'fictional',
  actor: () => editor,
  signedIn: () => editor,
  sessionBinding: () => 'fictional-session',
  requireCsrf: () => undefined,
  verifyPassword: async () => editor,
};

async function serve(store: Store, withAuth: boolean) {
  const app = express();
  app.use(express.json());
  app.use('/api', salesForApp.marksRouter(store, withAuth ? auth : undefined));
  app.use('/api', salesForApp.recordsRouter(store, withAuth ? auth : undefined));
  return listen(app);
}

test('recordsRouter：GET /api/customers 列客户，POST /api/customers 新建', async () => {
  const base = businessBase(editor);
  const served = await serve(base.store, true);
  try {
    base.customer({ name: '虚构列表客户' });
    const list = named.parse(await (await fetch(served.api + '/customers')).json());
    assert.deepEqual(list.map((c) => c.name), ['虚构列表客户']);
    const created = await fetch(served.api + '/customers', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: '虚构接口客户' }),
    });
    assert.equal(created.status, 201);
    assert.equal(z.object({ name: z.string() }).parse(await created.json()).name, '虚构接口客户');
  } finally {
    await served.close();
    base.store.close();
  }
});

test('marksRouter：GET /api/products/:id/marks 列唛头；没给登录的上传一律拒绝', async () => {
  const base = businessBase(editor);
  const open = await serve(base.store, true);
  const closed = await serve(base.store, false);
  try {
    const product = base.product({ name: '虚构唛头纸箱' });
    const upload = (api: string) =>
      fetch(api + '/products/' + product.id + '/marks/upload?name=' + encodeURIComponent('虚构唛头.pdf'), {
        method: 'POST', headers: { 'content-type': 'application/pdf' }, body: new Uint8Array([37, 80, 68, 70]),
      });
    assert.equal((await upload(closed.api)).status, 403);
    assert.equal((await upload(open.api)).ok, true);
    const marks = files.parse(await (await fetch(open.api + '/products/' + product.id + '/marks')).json());
    assert.deepEqual(marks.map((m) => m.fileName), ['虚构唛头.pdf']);
  } finally {
    await open.close();
    await closed.close();
    base.store.close();
  }
});

test('createOrder：要带请求号，同一个账号同一个请求号重试回原订单', () => {
  const base = businessBase(editor);
  try {
    const customer = base.customer({ name: '虚构收件客户' });
    const product = base.product({ name: '虚构收件纸箱' });
    const body = {
      requestId: randomUUID(), customerId: customer.id, orderDate: '2026-10-01', deliveryDate: '2026-10-30', status: '待确认',
      lines: [base.line(product, 20)],
    };
    const first = salesForApp.createOrder(base.store, body, editor);
    assert.equal(first.customerId, customer.id);
    assert.equal(first.lines[0].shippingStatus, '未发货');
    assert.equal(salesForApp.createOrder(base.store, body, editor).id, first.id);
    assert.throws(() => salesForApp.createOrder(base.store, { ...body, requestId: undefined }, editor), /请刷新页面/);
  } finally {
    base.store.close();
  }
});
