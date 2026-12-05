// 助手从收件新建订单（inbox.create_order）：和收件箱页面的“新建订单”同一个服务（InboxService.createOrder），
// 出确认卡片、人点了确认才建订单并把收件标为已处理；权限和页面一样要能改业务。助手读到的收件和页面一样写处理人的名字。
// 内存库、虚构数据、模型用替身。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Actor } from '../../core/server/index.js';
import { InboxService } from '../../inbox/server/index.js';
import { ImportManager } from '../../import/server/index.js';
import { sales } from '../../sales/server/index.js';
import { businessBase } from '../../../tests/support/business-base-fixture.js';
import { actor, pageActor, noAccounts } from '../../../tests/support/actor-fixture.js';
import { readAs } from '../../../tests/support/read-result.js';
import { assistantFixture, confirmCard, lastCard, toolsOf } from './assistant-support-fixture.js';

type Line = { label: string; value: string };
const shown = (plan: { label: string; summary?: Line[] }) => [plan.label, ...(plan.summary ?? []).map((l) => l.label + '：' + l.value)];

function setup() {
  const f = assistantFixture();
  const base = businessBase(actor, f.store);
  const customer = base.customer({ name: '虚构客户丙', phone: '333' });
  const product = base.product({ name: '虚构纸箱丙' });
  const inbox = new InboxService(f.store, ImportManager.importRecords(f.store), noAccounts);
  const mail = inbox.ingest({ channel: 'manual', externalId: randomUUID(), kind: 'text', text: '虚构客户丙下周要纸箱丙500只', receivedAt: '2026-11-05T10:00:00Z' });
  const order = {
    customerId: customer.id,
    orderDate: '2026-11-05',
    deliveryDate: '2026-11-20',
    status: '待确认',
    lines: [{ productId: product.id, quantity: 500, unit: '只', unitPriceExact: '1.2' }],
  };
  const call = (args: Record<string, unknown> = {}) => ({
    message: '',
    toolCalls: [{ name: 'inbox.create_order', args: { id: mail.id, expectedVersion: mail.version, order, ...args } }],
  });
  return { f, inbox, mail, order, call, orders: () => sales(f.store).orders() };
}

test('从收件新建订单：出确认卡片，列全订单内容、写明收件标为已处理；没点确认不建，点了才建、收件记下单号', async () => {
  const s = setup();
  try {
    const t = s.f.manager.create(actor);
    s.f.replies.push(s.call());
    const view = await s.f.say(t.id, '把收件箱那条建成订单');
    assert.deepEqual(shown(lastCard(view)), [
      '从收件新建订单：订单（虚构客户丙）',
      '新建：订单（虚构客户丙）',
      '状态：待确认',
      '客户：虚构客户丙',
      '下单日期：2026-11-05',
      '交货日期：2026-11-20',
      '币种：人民币',
      '明细：虚构纸箱丙 500 只 × 1.20 元',
      '连带：收件 虚构客户丙下周要纸箱丙500只 状态：待处理 → 已处理',
    ]);
    assert.equal(s.orders().length, 0, '没点确认不建订单');
    assert.equal(s.inbox.get(s.mail.id).status, 'pending', '没点确认收件还是待处理');
    await confirmCard(s.f, view, 0, actor, 's');
    const [made] = s.orders();
    assert.equal(s.orders().length, 1);
    assert.deepEqual([made.customerId, made.lines.map((l) => [l.productId, l.quantity, l.unitPriceExact])], [s.order.customerId, [[s.order.lines[0].productId, 500, '1.2000']]]);
    const item = s.inbox.get(s.mail.id);
    assert.deepEqual([item.status, item.convertedKind, item.order?.number], ['converted', 'order', made.number]);
    assert.deepEqual(s.inbox.byOrder(made.id).map((i) => i.id), [s.mail.id], '订单查得到来源收件');
  } finally {
    s.f.close();
  }
});

test('助手读到的收件写处理人的名字（和收件箱页面同一个账号读法）', () => {
  const s = setup();
  try {
    s.inbox.setStatus(s.mail.id, { status: 'converted', expectedVersion: s.mail.version }, actor);
    const tools = toolsOf(s.f.store, { accounts: { listAccounts: () => [{ id: actor.id, name: '虚构处理人', level: 'admin', disabled: false }] } });
    assert.equal(readAs(tools.read('inbox.list', { id: s.mail.id }, actor), { handledByName: z.string().nullable() }).handledByName, '虚构处理人');
  } finally {
    s.f.close();
  }
});

test('从收件新建订单：和页面同一套拦法——已标为已处理的不建、订单内容不对说清楚；没有改业务权限的账号用不了', () => {
  const s = setup();
  try {
    const tools = s.f.manager.tools;
    const prepare = (args: Record<string, unknown>, who: Actor = actor) =>
      tools.prepare('inbox.create_order', { id: s.mail.id, expectedVersion: s.mail.version, order: s.order, ...args }, who, 'card');
    assert.throws(() => prepare({ order: { ...s.order, lines: [] } }), /至少要有一行明细/);
    assert.throws(() => prepare({ order: { ...s.order, colour: '红' } }), /不支持的业务字段：colour/);
    assert.throws(() => prepare({}, pageActor({ id: 'viewer', name: '虚构只读', permissions: [] })), /权限/);
    const done = s.inbox.setStatus(s.mail.id, { status: 'converted', expectedVersion: s.mail.version }, actor);
    assert.throws(() => prepare({ expectedVersion: done.version }), /这条收件已标为已处理；要建订单请先恢复待处理/);
    assert.equal(s.orders().length, 0);
  } finally {
    s.f.close();
  }
});
