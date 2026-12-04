// 从收件新建订单（POST /api/inbox/:id/order，modules/inbox/server/service.ts 的 createOrder）和收件、订单互相的来源链接
// （收件的 order、GET /api/inbox/by-order/:orderId）：两个标签页同时建只建一张；同一窗重试回原单；订单内容不对收件不动；
// 订单归档、永久删除后收件怎么显示，删了能恢复待处理重建；转订单（AI）走导入记录，工作区删了链接照样在。内存库、临时目录、虚构数据。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { z } from 'zod';
import { Store, count, localAdministratorActor } from '../../modules/core/server/index.js';
import { AiSettingsManager } from '../../modules/ai/server/index.js';
import { InboxService } from '../../modules/inbox/server/index.js';
import { ImportManager } from '../../modules/import/server/index.js';
import { DatabaseMaintenanceService } from '../../modules/lifecycle/server/index.js';
import { startHttp } from '../support/http-fixture.js';
import { superActor } from '../support/actor-fixture.js';
import { testProtector } from '../support/fake-deepseek.js';
import { tempDir, testImports } from '../support/order-import-fixture.js';

const password = 'Fictional-staff-123';
const saved = z.looseObject({ id: z.number() });
const orderRef = z.object({ id: z.number(), number: z.string(), archived: z.boolean(), deleted: z.boolean() });
const item = z.looseObject({ id: z.number(), version: z.number(), status: z.string(), order: orderRef.nullable() });
const created = z.object({ item, order: z.looseObject({ id: z.number(), number: z.string() }) });
const message = z.object({ message: z.string() });
const json = async <S extends z.ZodType>(schema: S, r: Response) => schema.parse(await r.json());
const orders = (store: Store) => count(store.db, 'SELECT count(*) AS n FROM orders');

/** 起服务、建一条文字收件、一位客户和一个产品；body(n) 是一张订单的内容 */
async function setup(options: Parameters<typeof startHttp>[1] = {}) {
  const store = new Store(':memory:'),
    h = await startHttp(store, options);
  const customer = await json(saved, await h.send('/customers', { name: '虚构客户' }, h.cookie));
  const product = await json(saved, await h.send('/products', { name: '虚构纸箱' }, h.cookie));
  const mail = await json(item, await h.send('/inbox', { text: '虚构客户：下周要 500 只纸箱' }, h.cookie));
  const order = (notes = '') => ({
    customerId: customer.id,
    orderDate: '2026-12-04',
    deliveryDate: '2026-12-11',
    status: '待确认',
    notes,
    lines: [{ productId: product.id, quantity: 500, unit: '只', unitPriceCents: 120 }],
  });
  const build = (cookie: string, o = order(), requestId = randomUUID(), expectedVersion = mail.version) =>
    h.send('/inbox/' + mail.id + '/order', { expectedVersion, requestId, order: o }, cookie);
  const close = async () => {
    await h.close();
    store.close();
  };
  return { store, h, mail, order, build, close };
}

test('两个标签页（两个账号）同时从同一条收件新建订单：只建一张，后到的回 409 写明单号；收件已处理、记着这张订单，订单查得到来源', async () => {
  const f = await setup();
  try {
    await f.h.enterSuperMode();
    assert.equal((await f.h.send('/auth/users', { name: '虚构业务员', password, level: 'staff' }, f.h.cookie)).status, 201);
    const staff = await f.h.login('虚构业务员', password);
    const answers = await Promise.all([f.build(f.h.cookie), f.build(staff, f.order('另一个窗填的'))]);
    assert.deepEqual(answers.map((r) => r.status).sort(), [201, 409]);
    assert.equal(orders(f.store), 1);
    const ok = await json(created, answers.find((r) => r.status === 201) ?? answers[0]);
    const refused = await json(message, answers.find((r) => r.status === 409) ?? answers[1]);
    assert.equal(refused.message, '这条收件已经建过订单 ' + ok.order.number + '，这次没有再建。');
    assert.equal(ok.item.status, 'converted');
    assert.deepEqual(ok.item.order, { id: ok.order.id, number: ok.order.number, archived: false, deleted: false });
    const sources = z.array(item).parse(await (await f.h.get('/inbox/by-order/' + ok.order.id)).json());
    assert.deepEqual(sources.map((s) => s.id), [f.mail.id]);
  } finally {
    await f.close();
  }
});

test('同一个窗重试（同一个请求号、同样的内容）回同一张订单，不多建', async () => {
  const f = await setup();
  try {
    const requestId = randomUUID();
    const first = await f.build(f.h.cookie, f.order(), requestId),
      again = await f.build(f.h.cookie, f.order(), requestId);
    assert.deepEqual([first.status, again.status], [201, 201]);
    assert.equal((await json(created, again)).order.id, (await json(created, first)).order.id);
    assert.equal(orders(f.store), 1);
  } finally {
    await f.close();
  }
});

test('订单内容不对（没写明细）：订单的报错原样回来，一张不建，收件还是待处理', async () => {
  const f = await setup();
  try {
    const refused = await f.build(f.h.cookie, { ...f.order(), lines: [] });
    assert.equal(refused.status, 400);
    assert.equal(orders(f.store), 0);
    const now = await json(item, await f.h.get('/inbox/' + f.mail.id));
    assert.deepEqual([now.status, now.version, now.order], ['pending', f.mail.version, null]);
  } finally {
    await f.close();
  }
});

test('改状态的地址不收“已转订单”（先建单、后标记的旧做法）：带订单种类回 400、收件不动；手工“标为已处理”照旧', async () => {
  const f = await setup();
  try {
    const status = (body: object) => f.h.send('/inbox/' + f.mail.id + '/status', body, f.h.cookie);
    const marked = { status: 'converted', expectedVersion: f.mail.version };
    for (const old of [{ convertedKind: 'order' }, { convertedKind: 'order', convertedRef: 'ws-fictional' }])
      assert.equal((await status({ ...marked, ...old })).status, 400);
    const unchanged = await json(item, await f.h.get('/inbox/' + f.mail.id));
    assert.deepEqual([unchanged.status, unchanged.version], ['pending', f.mail.version]);
    const handled = await status(marked);
    assert.equal(handled.status, 200);
    const done = z.looseObject({ status: z.string(), convertedKind: z.null(), convertedRef: z.null(), order: z.null() });
    assert.equal(done.parse(await handled.json()).status, 'converted');
  } finally {
    await f.close();
  }
});

test('订单归档后收件标着已归档；永久删除前不能恢复待处理，删了以后能，恢复时清掉关联、审计留原单号，可以重新建', async () => {
  const f = await setup();
  try {
    const first = await json(created, await f.build(f.h.cookie));
    const restore = (version: number) =>
      f.h.send('/inbox/' + f.mail.id + '/status', { status: 'pending', expectedVersion: version }, f.h.cookie);
    const kept = await restore(first.item.version);
    assert.equal(kept.status, 409);
    assert.equal((await json(message, kept)).message, '这条收件建了订单 ' + first.order.number + '，不能改状态。');
    f.store.markArchived('orders', first.order.id, 'tester');
    assert.equal((await json(item, await f.h.get('/inbox/' + f.mail.id))).order?.archived, true);
    f.store.unarchive('orders', first.order.id);

    const service = new DatabaseMaintenanceService(f.store),
      who = superActor(),
      selection = { module: 'orders', items: [{ id: first.order.id, version: 1 }] };
    const plan = service.preview(selection, who);
    service.delete({ ...selection, requestId: randomUUID(), deletionDigest: plan.digest }, who, 'test-binding');
    const gone = await json(item, await f.h.get('/inbox/' + f.mail.id));
    assert.deepEqual(gone.order, { id: first.order.id, number: first.order.number, archived: false, deleted: true });

    const back = await restore(gone.version);
    assert.equal(back.status, 200);
    const restored = await json(item, back);
    assert.deepEqual([restored.status, restored.order], ['pending', null]);
    const trail = z.object({ document: z.string() }).array().parse(
      f.store.db.prepare("SELECT document FROM business_audit WHERE entity='inbox_items' ORDER BY id").all(),
    );
    assert.match(trail.at(-1)?.document ?? '', new RegExp(first.order.number), '恢复的审计里留着原单号');
    const again = await f.build(f.h.cookie, f.order(), randomUUID(), gone.version + 1);
    assert.equal(again.status, 201);
  } finally {
    await f.close();
  }
});

test('转订单（AI）的收件：导入出的订单从导入记录查，收件看得到单号、订单查得到来源；识别工作区永久删除后照样在', async () => {
  const temp = tempDir('erp-inbox-order-'),
    store = new Store(':memory:'),
    settings = new AiSettingsManager({ protector: testProtector }),
    imports = testImports({ directory: join(temp.dir, 'imports'), settings, store });
  const h = await startHttp(store, { imports });
  try {
    const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from('虚构原件-转订单')]);
    const mail = new InboxService(store, ImportManager.importRecords(store)).ingest({
      channel: 'manual',
      externalId: 'fictional-ai',
      kind: 'image',
      receivedAt: '2026-12-04T08:00:00Z',
      file: { name: '虚构订单.png', mime: 'image/png', bytes: new Uint8Array(png) },
    });
    const converted = z.object({ workspaceId: z.string() }).parse(
      await (await h.send('/inbox/' + mail.id + '/convert', { kind: 'order', expectedVersion: mail.version }, h.cookie)).json(),
    );
    const customer = await json(saved, await h.send('/customers', { name: '虚构客户' }, h.cookie));
    const product = await json(saved, await h.send('/products', { name: '虚构纸箱' }, h.cookie));
    const order = z.looseObject({ id: z.number(), number: z.string() }).parse(
      await (
        await h.send('/orders', {
          customerId: customer.id, orderDate: '2026-12-04', deliveryDate: '2026-12-11', status: '待确认', notes: '',
          lines: [{ productId: product.id, quantity: 100, unit: '只', unitPriceCents: 200 }], requestId: randomUUID(),
        }, h.cookie)
      ).json(),
    );
    // 正式导入写下的导入记录（只造读的人要的几项）：这份工作区导入出了这张订单
    store.db
      .prepare('INSERT INTO import_executions(id,source_id,file_hash,fingerprint,order_id,actor_id,created_at,document) VALUES(?,?,?,?,?,?,?,?)')
      .run('fictional-execution', converted.workspaceId, 'fictional-hash', 'fictional-fp', order.id, 'tester', '2026-12-04T09:00:00Z',
        JSON.stringify({ orderId: order.id, orderNumber: order.number }));
    const expected = { id: order.id, number: order.number, archived: false, deleted: false };
    assert.deepEqual((await json(item, await h.get('/inbox/' + mail.id))).order, expected);
    const sources = () => h.get('/inbox/by-order/' + order.id).then(async (r) => z.array(item).parse(await r.json()));
    assert.deepEqual((await sources()).map((s) => s.id), [mail.id]);

    const workspace = imports.get(converted.workspaceId);
    const owner = localAdministratorActor({ ...superActor(), id: 'fictional-owner' });
    const removed = await imports.deleteMany({ items: [{ id: workspace.id, version: workspace.revision }] }, owner);
    assert.ok(removed.results.every((r) => r.success), '工作区删掉了');
    assert.deepEqual((await json(item, await h.get('/inbox/' + mail.id))).order, expected);
    assert.deepEqual((await sources()).map((s) => s.id), [mail.id]);
  } finally {
    await h.close();
    imports.close();
    store.close();
    temp.remove();
  }
});
