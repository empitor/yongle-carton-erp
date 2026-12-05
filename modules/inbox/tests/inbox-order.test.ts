// 从收件新建订单和收件、订单互相找（modules/inbox/server/service.ts 的 createOrder、byOrder，item-orders.ts）：
// 订单那一步用替身，只看收件箱这边的一起办成、拦截和显示；真订单、两个窗口同时建、删除归档见 tests/flows/inbox-order.test.ts。
import { pageActor } from '../../../tests/support/actor-fixture.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { AppError, ConflictError, Store } from '../../core/server/index.js';
import { InboxService, type InboxOrderTarget } from '../server/service.js';
import type { ImportedOrder, InboxImportLinks } from '../server/item-orders.js';

const actor = pageActor({ id: 'tester', name: '虚构测试', permissions: ['business:edit'] });
const order = { customerId: 1, lines: [{ productId: 1, quantity: 500 }] };

/** 导入记录替身：imported 里有的工作区算导入过（按工作区编号），导入出的订单反查来源工作区 */
function importRecords(imported: ReadonlyMap<string, ImportedOrder>): InboxImportLinks {
  return {
    importedOrders: (ids) => new Map([...imported].filter(([id]) => ids.includes(id))),
    importSources: (orderId) => [...imported].filter(([, o]) => o.orderId === orderId).map(([id]) => id),
  };
}

function setup(imported: ReadonlyMap<string, ImportedOrder> = new Map()) {
  const store = new Store(':memory:'),
    inbox = new InboxService(store, importRecords(imported));
  const mail = inbox.ingest({
    channel: 'manual',
    externalId: randomUUID(),
    kind: 'text',
    text: '虚构客户：下周要 500 只纸箱',
    receivedAt: '2026-11-05T10:00:00Z',
  });
  const made: Record<string, unknown>[] = [];
  /** 订单替身：记下收到的订单内容，回第几张 */
  const orders: InboxOrderTarget = {
    create: (body) => {
      made.push(body);
      return { id: made.length, number: 'ZX-虚构-' + made.length, version: 1 };
    },
  };
  const build = (expectedVersion = mail.version, requestId = randomUUID(), target = orders) =>
    inbox.createOrder(mail.id, { expectedVersion, requestId, order }, actor, target);
  return { store, inbox, mail, made, build };
}

test('新建订单：订单内容带上请求号交给订单那一步；收件标为已处理、记下订单编号和单号、版本加一，审计记单号', () => {
  const f = setup();
  try {
    const requestId = randomUUID();
    const done = f.build(f.mail.version, requestId);
    assert.deepEqual(f.made, [{ ...order, requestId }]);
    assert.deepEqual(done.order, { id: 1, number: 'ZX-虚构-1', version: 1 });
    assert.deepEqual([done.item.status, done.item.convertedKind, done.item.convertedRef], ['converted', 'order', null]);
    assert.equal(done.item.version, f.mail.version + 1);
    assert.deepEqual(done.item.order, { id: 1, number: 'ZX-虚构-1', archived: false, deleted: false });
    assert.deepEqual(f.inbox.byOrder(1).map((i) => i.id), [f.mail.id]);
    const trail = f.store.db.prepare("SELECT action, document FROM business_audit WHERE entity='inbox_items'").all();
    assert.equal(trail.at(-1)?.action, 'to-order');
    assert.match(String(trail.at(-1)?.document), /ZX-虚构-1/);
  } finally {
    f.store.close();
  }
});

test('同一个请求号重试回第一次那张，不再叫订单那一步；换个请求号再建回 409 写明已建的单号', () => {
  const f = setup();
  try {
    const requestId = randomUUID();
    const first = f.build(f.mail.version, requestId);
    assert.deepEqual(f.build(f.mail.version, requestId).order, first.order);
    assert.equal(f.made.length, 1);
    assert.throws(
      () => f.build(),
      (e: unknown) => e instanceof AppError && e.status === 409 && e.message === '这条收件已经建过订单 ZX-虚构-1，这次没有再建。',
    );
    assert.equal(f.made.length, 1);
  } finally {
    f.store.close();
  }
});

test('订单那一步出错、或建完收件被别处改过：订单和已处理都不留，收件还是待处理', () => {
  const f = setup();
  try {
    const refused: InboxOrderTarget = {
      create: () => {
        throw new AppError('订单至少要有一行明细。', 400);
      },
    };
    assert.throws(() => f.build(f.mail.version, randomUUID(), refused), /订单至少要有一行明细/);
    // 订单那一步办完时收件被别处改了（版本变了）：收件这边对不上就整个退回，订单那一步写的也不留
    const raced: InboxOrderTarget = {
      create: () => {
        f.store.db.prepare('UPDATE inbox_items SET version=version+1 WHERE id=?').run(f.mail.id);
        return { id: 7, number: 'ZX-虚构-7', version: 1 };
      },
    };
    assert.throws(() => f.build(f.mail.version, randomUUID(), raced), ConflictError);
    const now = f.inbox.get(f.mail.id);
    assert.deepEqual([now.status, now.version, now.order], ['pending', f.mail.version, null]);
    assert.equal(f.store.db.prepare("SELECT count(*) n FROM operation_requests WHERE kind='inbox-order'").get()?.n, 0);
  } finally {
    f.store.close();
  }
});

test('不是待处理的不建：忽略的、标为已处理的说明怎么办，过期版本冲突；建了订单的不能改状态、不能再转入 AI 导入', async () => {
  const f = setup();
  try {
    assert.throws(() => f.build(f.mail.version + 1), ConflictError);
    const ignored = f.inbox.setStatus(f.mail.id, { status: 'ignored', expectedVersion: f.mail.version }, actor);
    assert.throws(() => f.build(ignored.version), /已忽略，没有建订单；要建请先恢复待处理/);
    const back = f.inbox.setStatus(f.mail.id, { status: 'pending', expectedVersion: ignored.version }, actor);
    const done = f.build(back.version);
    assert.throws(
      () => f.inbox.setStatus(f.mail.id, { status: 'pending', expectedVersion: done.item.version }, actor),
      (e: unknown) => e instanceof AppError && e.status === 409 && e.message === '这条收件建了订单 ZX-虚构-1，不能改状态。',
    );
    const uploads: string[] = [];
    const imports = {
      upload: async (_bytes: Buffer, name: string) => {
        uploads.push(name);
        return { workspace: { id: 'ws-虚构', revision: 1, mode: 'order' } };
      },
      setMode: () => ({ id: 'ws-虚构', revision: 1, mode: 'order' }),
    };
    const toImport = () => f.inbox.toImport(f.mail.id, { kind: 'order', expectedVersion: done.item.version }, actor, imports);
    await assert.rejects(toImport(), /这条收件建了订单 ZX-虚构-1，不用再转入 AI 导入/);
    // 订单永久删除以后（数据管理删除时留墓碑）：说明要先恢复待处理，和改状态的说法一致
    f.store.db
      .prepare("INSERT INTO permanent_record_deletions(entity,record_id,deleted_at,actor_id,label) VALUES('orders',1,?,'tester','ZX-虚构-1')")
      .run('2026-11-06T10:00:00Z');
    await assert.rejects(toImport(), (e: unknown) =>
      e instanceof AppError && e.status === 409 && e.message === '这条收件建过的订单 ZX-虚构-1 已永久删除，要转入 AI 导入请先恢复待处理。');
    assert.deepEqual([uploads, f.made.length], [[], 1]);
  } finally {
    f.store.close();
  }
});

test('转订单（AI）的收件：订单按导入记录查（替身），归档、永久删除照导入记录显示；订单查得到来源收件', async () => {
  const imported = new Map<string, ImportedOrder>([['ws-虚构', { orderId: 9, orderNumber: 'ZX-虚构-9', archived: true }]]);
  const f = setup(imported);
  try {
    const scan = f.inbox.ingest({
      channel: 'manual',
      externalId: randomUUID(),
      kind: 'image',
      receivedAt: '2026-11-05T11:00:00Z',
      file: { name: '虚构订单.png', mime: 'image/png', bytes: new Uint8Array([1, 2, 3]) },
    });
    const workspace = { id: 'ws-虚构', revision: 1, mode: 'order' };
    const uploads = { upload: async () => ({ workspace }), setMode: () => workspace };
    const { item } = await f.inbox.toImport(scan.id, { kind: 'order', expectedVersion: scan.version }, actor, uploads);
    assert.deepEqual(item.order, { id: 9, number: 'ZX-虚构-9', archived: true, deleted: false });
    assert.deepEqual(f.inbox.list({ status: 'converted' }).rows.map((r) => r.order?.number), ['ZX-虚构-9']);
    assert.deepEqual(f.inbox.byOrder(9).map((i) => i.id), [scan.id]);
    assert.deepEqual(f.inbox.byOrder(10), []);
    imported.set('ws-虚构', { orderId: 9, orderNumber: 'ZX-虚构-9', archived: true, permanentlyDeleted: true });
    assert.deepEqual(f.inbox.get(scan.id).order, { id: 9, number: 'ZX-虚构-9', archived: false, deleted: true });
  } finally {
    f.store.close();
  }
});
