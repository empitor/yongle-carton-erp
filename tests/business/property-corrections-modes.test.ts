// 三种更正（到货、送货、完工）的多种改法 × 谁来改：业务账号、超级管理员模式（含模式已过期）、本机管理员各能改哪些，
// 不能改的被拒且库里不变，能改的办成（预览和执行一致、防重复、旧版本被拒，property-corrections-fixture.ts）；
// 预览以后单据被别人更正、被改说明、库存被领用，提交阶段被拒且库里不变，重新预览后照办。内存库、虚构数据。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { AppError, type Actor } from '../../modules/core/server/index.js';
import { documentCorrections, flowForAdmin } from '../../modules/flow/server/index.js';
import { pageActor } from '../support/actor-fixture.js';
import { clerk, flowFixture, localAdmin } from '../support/flow-fixture.js';
import { shipOnDocDate } from '../support/ship-date.js';
import { attemptCorrection, effectiveIds, snapshot, useStock } from './property-corrections-fixture.js';

type Kind = 'arrival' | 'delivery' | 'production';

/** 进了超级管理员模式、但不是本机管理员的账号；expired 是模式已过期 */
const superUser = (expired = false): Actor =>
  pageActor({
    id: 'fictional-super',
    name: '虚构超级管理员',
    role: 'super_admin',
    permissions: ['business:edit'],
    superAdminMode: true,
    superAdminUntil: Date.now() + (expired ? -1000 : 3600000),
  });
const who = { 业务账号: () => clerk, 超级管理员模式: () => superUser(), 模式已过期: () => superUser(true), 本机管理员: localAdmin };
type Who = keyof typeof who;
const everyone: Who[] = ['业务账号', '超级管理员模式', '模式已过期', '本机管理员'];

/** 成品期初 500 只；一张 100 只的订单出库 30 只；纸板到货 100 张；完工 20 只、领 10 张纸板 */
function world() {
  const f = flowFixture(clerk);
  f.stockIn('500');
  const order = f.order(100);
  const d = f.draft('delivery', {
    customerId: f.customer.id,
    lines: [{ orderId: order.id, orderLineId: order.lines[0].id, stockId: f.finished.id, quantity: '30' }],
  });
  f.confirmId(d.id, shipOnDocDate(f.flow, d.id));
  f.arrive(randomUUID(), '100');
  const task = f.task({ productId: f.product.id, quantity: '100', unit: '只', orderIds: [order.id], plannedDate: '2026-10-27' });
  f.confirm('production', {
    taskId: task.id,
    productId: f.product.id,
    finishedStockId: f.finished.id,
    goodQuantity: '20',
    operator: '虚构员工',
    materials: [{ stockId: f.raw.id, issued: '10', returned: '0' }],
  });
  return { ...f, used: new Map<number, number>() };
}
type World = ReturnType<typeof world>;
/** 这种单据现在有效的那一张 */
function current(f: World, kind: Kind) {
  const [id] = effectiveIds(f.store, kind);
  assert.ok(id, '有一张有效的' + kind);
  return f.flow.get(id);
}

const localOnly = /要本机管理员来做/;
const superOnly = /更正完工要用超级管理员账号/;
const modeExpired = /更正完工要先在账号菜单的“系统维护”里验证密码/;
const overNeedsSuper = /超订单数量发货要用超级管理员账号/;
/** 一种改法：改什么（预览输入里除版本、原因外的部分）；refused 是谁来改会被拒、拒的说法（没列出的人能办成） */
type Change = { name: string; input: Record<string, unknown>; refused: Partial<Record<Who, RegExp>> };
const changes: Record<Kind, Change[]> = {
  arrival: [
    { name: '改数量', input: { lines: [{ index: 0, quantity: '90' }] }, refused: {} },
    { name: '改日期', input: { date: '2026-10-26', lines: [{ index: 0, quantity: '90' }] }, refused: { 业务账号: localOnly, 超级管理员模式: localOnly, 模式已过期: localOnly } },
    { name: '改送货单号', input: { reference: '虚构单号-改', lines: [{ index: 0, quantity: '90' }] }, refused: { 业务账号: localOnly, 超级管理员模式: localOnly, 模式已过期: localOnly } },
    { name: '改单价', input: { lines: [{ index: 0, quantity: '90', unitPrice: '1.5', priceBasis: 'quantity' }] }, refused: { 业务账号: localOnly, 超级管理员模式: localOnly, 模式已过期: localOnly } },
  ],
  delivery: [
    { name: '改少数量', input: { lines: [{ index: 0, quantity: '20' }] }, refused: {} },
    { name: '改出库日期', input: { date: '2026-10-26', lines: [{ index: 0, quantity: '20' }] }, refused: { 业务账号: localOnly, 超级管理员模式: localOnly, 模式已过期: localOnly } },
    {
      name: '超订单多发',
      input: { lines: [{ index: 0, quantity: '150' }], allowOverdelivery: true, overdeliveryReason: '虚构：客户临时加单' },
      refused: { 业务账号: overNeedsSuper, 模式已过期: /超订单数量发货要先在账号菜单的“系统维护”里验证密码/ },
    },
  ],
  production: [
    { name: '改合格数', input: { goodQuantity: '25' }, refused: { 业务账号: superOnly, 模式已过期: modeExpired } },
    { name: '改领料', input: { materials: [{ index: 0, issued: '12', returned: '1' }] }, refused: { 业务账号: superOnly, 模式已过期: modeExpired } },
    { name: '改完工日期', input: { date: '2026-10-26' }, refused: { 业务账号: superOnly, 模式已过期: modeExpired, 超级管理员模式: localOnly } },
  ],
};

/** 一种单据：每种身份各起一套数据，按顺序试每种改法（办成的在替代单上接着改），被拒的只因为该拒的原因、库里不变 */
function tryAll(kind: Kind) {
  for (const name of everyone) {
    const f = world();
    try {
      for (const c of changes[kind]) {
        const doc = current(f, kind),
          expected = c.refused[name];
        const input = { expectedVersion: doc.version, reason: '虚构：' + c.name, ...c.input };
        const outcome = attemptCorrection(f.store, f.ops, { id: doc.id, input, who: who[name](), refusable: expected ?? /^$/ });
        assert.equal(outcome.ok, !expected, name + c.name + (outcome.ok ? '办成了' : '被拒：' + outcome.refused));
      }
    } finally {
      f.store.close();
    }
  }
}

test('到货更正：业务账号、超级管理员模式只能改数量，改日期、送货单号、单价要本机管理员', () => tryAll('arrival'));
test('送货更正：业务账号能改少数量，超订单多发要超级管理员模式（过期的不行），改出库日期要本机管理员', () => tryAll('delivery'));
test('完工更正：要超级管理员模式（业务账号、模式已过期的不行），改完工日期要本机管理员', () => tryAll('production'));

/** 每种单据一种能办成的改法（本机管理员办） */
const plain: Record<Kind, Record<string, unknown>> = {
  arrival: { lines: [{ index: 0, quantity: '90' }] },
  delivery: { lines: [{ index: 0, quantity: '25' }] },
  production: { goodQuantity: '15' },
};
/** 预览以后插进来的变化：谁先把同一张更正了、改了说明、领用掉一部分库存；pattern 是提交时被拒的说法 */
const interference = [
  {
    name: '别人先更正了同一张',
    pattern: /只能更正有效的/,
    act: (f: World, kind: Kind) => {
      const doc = current(f, kind);
      const other = { ...plain[kind], expectedVersion: doc.version, reason: '虚构：别人先改' };
      const altered = kind === 'production' ? { ...other, goodQuantity: '18' } : kind === 'delivery' ? { ...other, lines: [{ index: 0, quantity: '28' }] } : { ...other, lines: [{ index: 0, quantity: '95' }] };
      const preview = documentCorrections.planCorrection(f.store, doc.id, altered, localAdmin());
      documentCorrections.correctDocument(f.store, doc.id, { ...altered, previewDigest: preview.previewDigest, requestId: randomUUID() }, localAdmin());
    },
    again: false,
  },
  {
    name: '改了说明',
    pattern: /版本已改变/,
    act: (f: World, kind: Kind) => {
      const doc = current(f, kind);
      flowForAdmin.updateDocumentInfo(f.store, doc.id, { expectedVersion: doc.version, notes: '虚构备注' }, clerk);
    },
    again: true,
  },
  {
    name: '领用掉一部分库存',
    pattern: /预览以后数据已变化，请重新预览/,
    act: (f: World, kind: Kind) => useStock(f.flow, kind === 'delivery' ? f.finished.id : f.raw.id, 5, f.used),
    again: true,
  },
];

for (const kind of ['arrival', 'delivery', 'production'] as const)
  test(kind + '：预览以后被别人更正、改说明、领用库存，提交阶段被拒、库里不变；还能改的重新预览后照办', () => {
    for (const step of interference) {
      const f = world();
      try {
        const doc = current(f, kind),
          input = { expectedVersion: doc.version, reason: '虚构：' + step.name, ...plain[kind] };
        const preview = documentCorrections.planCorrection(f.store, doc.id, input, localAdmin());
        step.act(f, kind);
        const before = snapshot(f.store);
        assert.throws(
          () => documentCorrections.correctDocument(f.store, doc.id, { ...input, previewDigest: preview.previewDigest, requestId: randomUUID() }, localAdmin()),
          (e: unknown) => e instanceof AppError && e.status === 409 && step.pattern.test(e.message),
          step.name + '以后提交要被拒',
        );
        assert.equal(snapshot(f.store), before, step.name + '：提交被拒，库里不变');
        if (!step.again) continue;
        const fresh = current(f, kind);
        const redo = attemptCorrection(f.store, f.ops, { id: fresh.id, input: { ...input, expectedVersion: fresh.version }, who: localAdmin(), refusable: /^$/ });
        assert.ok(redo.ok, step.name + '以后重新预览能办成');
      } finally {
        f.store.close();
      }
    }
  });
