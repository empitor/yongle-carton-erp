import { stockByProduct } from '../../modules/operations/shared/index.js';
import { salesWrites } from '../support/sales-writes.js';
import { trackOrders } from '../../modules/sales/server/index.js';
import { trackedOrder } from '../../modules/sales/tests/sales-support-fixture.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { orderSchema, productSchema, sameSpecification, salesForOperations } from '../../modules/sales/shared/index.js';
import { deliveryBlockers, deliveryCandidates, planOrderDelivery, flowForAssistant, flowForOverview } from '../../modules/flow/shared/index.js';
import { orderNextSteps } from '../../modules/overview/shared/index.js';
import { formatStockSize } from '../../modules/operations/shared/index.js';
import { operationsParts } from '../../modules/operations/web/index.js';
import { quantityUnits } from '../../modules/core/shared/index.js';
import { actor } from '../support/actor-fixture.js';
import { businessBase } from '../support/business-base-fixture.js';

/**
 * 和用户本机遇到的一样：订单明细规格只写了产品名称、没写数量单位；成品库存按“只”，规格是尺寸+材质+楞型。
 */
function setup(unit?: string, specification = '虚构纸箱A-300x200x150') {
  const base = businessBase(actor),
    { store, ops, flow } = base;
  const customer = base.customer({ name: '虚构测试客户' });
  const product = base.product({ name: '虚构纸箱A-300x200x150', length: 300, width: 200, height: 150, dimensionUnit: 'mm', material: '虚构三层瓦楞纸板', flute: 'B楞' });
  const order = base.order(
    customer,
    [{ productId: product.id, productName: product.name, specification, quantity: 1000, unitPriceCents: 350, notes: '', ...(unit ? { unit } : {}) }],
    { orderDate: '2026-11-09', deliveryDate: '2026-11-20', notes: '', costs: null },
  );
  const stock = base.finished(
    product,
    { name: product.name, specification: '300 × 200 × 150 mm / 虚构三层瓦楞纸板 / B楞' },
    { quantity: '1000', date: '2026-11-09' },
  );
  const item = () => flow.ops.views.items(true, stock.id)[0];
  return { store, ops, flow, base, check: base.check, customer, product, order, item };
}

test('订单规格只写了产品名称时不拿它和库存规格比对；写了别的规格仍要一致', () => {
  const f = setup('只');
  assert.equal(deliveryCandidates(f.item(), f.customer.id, trackOrders(f.store, salesWrites(f.store).orders())).length, 1, '产品、单位一致就能送');
  const g = setup('只', '400×300×200 五层');
  assert.equal(deliveryCandidates(g.item(), g.customer.id, trackOrders(g.store, salesWrites(g.store).orders())).length, 0, '尺寸不同的规格不混着发');
  assert.equal(deliveryBlockers(g.item(), trackOrders(g.store, salesWrites(g.store).orders()))[0].kind, 'spec');
});

test('“个”就是“只”：订单、库存品、生产任务写“个”都存成“只”；别的单位不收，提示先换算', () => {
  const f = setup('个');
  assert.equal(salesWrites(f.store).order(f.order.id)?.lines[0].unit, '只');
  // 成品一定关联产品，一个产品一个成品库存
  const [productB, productC] = ['虚构成品B', '虚构成品C'].map((name) => f.base.product({ name }));
  const finished = f.ops.saveItem({ name: '虚构成品B', kind: 'finished', unit: '个', productId: productB.id }, actor);
  assert.equal(finished.unit, '只');
  const blank = f.ops.saveItem({ name: '虚构成品C', kind: 'finished', productId: productC.id }, actor);
  assert.equal(blank.unit, '只', '成品不填单位就是只');
  const board = f.ops.saveItem({ name: '虚构纸板', kind: 'raw' }, actor);
  assert.equal(board.unit, '张', '原材料不填单位就是张');
  assert.throws(() => f.ops.saveItem({ name: '虚构成品D', kind: 'finished', unit: '箱' }, actor), /只有“只”/);
  assert.throws(() => f.ops.saveItem({ name: '虚构胶水', kind: 'raw', unit: '公斤' }, actor), /只有“张”/);
  assert.throws(
    () =>
      salesWrites(f.store).saveOrder(orderSchema.parse({
        customerId: f.customer.id,
        orderDate: '2026-11-10',
        deliveryDate: '2026-11-20',
        status: '已确认',
        notes: '',
        costs: null,
        lines: [{ productId: f.product.id, quantity: 10, unitPriceCents: 100, notes: '', unit: '箱' }],
      })),
    /只有“只”/,
  );
  // 数据库这一层的单位约束由 schema-constraints.test.ts 守着；已有的档案改成别的单位，保存服务照样拦并说明原因
  assert.throws(
    () => f.ops.saveItem({ name: '虚构成品B改名', kind: 'finished', unit: '箱', version: finished.version }, actor, finished.id),
    /只有“只”/,
  );
  const task = f.flow.save('task', { date: '2026-11-10', plannedDate: '2026-11-11', productId: f.product.id, quantity: '100', unit: '个', orderIds: [f.order.id], notes: '' }, actor);
  assert.equal(task.unit, '只');
});

test('排产按“只”算，只扣这个产品的成品库存；已有任务在做的不再排', () => {
  const order = { id: 1, number: '虚构单1', status: '已确认', lines: [{ id: 1, productId: 9, productName: '虚构箱', quantity: 1000, remainingQuantity: 1000, unit: '只' }] };
  const items = [
    { kind: 'finished', productId: 9, unit: '只', availableUnits: quantityUnits('300') },
    { kind: 'finished', productId: 10, unit: '只', availableUnits: quantityUnits('50') },
  ];
  const plan = flowForAssistant.planProductionForOrders([order], [{ tasks: [] }], items);
  assert.equal(plan.groups.length, 1);
  assert.equal(plan.groups[0].unit, '只');
  assert.equal(plan.groups[0].availableUnits, quantityUnits('300'), '只扣这个产品的库存，别的产品不相加');
  assert.equal(plan.groups[0].suggested, '700');
  const working = flowForAssistant.planProductionForOrders(
    [order],
    [{ tasks: [{ productId: 9, status: 'confirmed', quantity: '1000', completed: '0' }] }],
    items,
  );
  assert.equal(working.groups.length, 0, '已有任务在做，不再排一张');
  assert.match(working.skipped[0].reason, /已有生产任务在做/);
});

test('只有长宽的产品（隔板、垫片）也比规格：订单写的长宽不同被拦，相同放行；缺长、缺宽或没写尺寸单位的不比', () => {
  const stock = (patch: Partial<Parameters<typeof flowForOverview.specificationMismatch>[0]> = {}) => ({ productId: 1, length: 600, width: 400, height: null, dimensionUnit: 'mm', specification: '600 × 400 mm', ...patch });
  const line = (specification: string) => ({ specification, productName: '虚构隔板' });
  assert.equal(flowForOverview.specificationMismatch(stock(), line('500x400')), true);
  assert.equal(flowForOverview.specificationMismatch(stock(), line('600x400')), false);
  assert.equal(flowForOverview.specificationMismatch(stock(), line('600*400mm')), false);
  for (const patch of [{ width: null }, { length: null }, { dimensionUnit: null }])
    assert.equal(flowForOverview.specificationMismatch(stock(patch), line('500x400')), false, JSON.stringify(patch));
  // 服务端出库、页面排送货是同一个判断：成品库存的尺寸和规格说明跟着产品
  const base = businessBase(actor),
    { store, flow } = base;
  try {
    const customer = base.customer({ name: '虚构隔板客户' });
    const product = base.product({ name: '虚构隔板', length: 600, width: 400, dimensionUnit: 'mm' });
    const item = base.finished(product, { name: product.name });
    assert.equal(item.specification, '600 × 400 mm', '没填的高不写占位');
    const orderFor = (specification: string) =>
      salesWrites(store).saveOrder(
        orderSchema.parse({
          customerId: customer.id,
          orderDate: '2026-11-09',
          deliveryDate: '2026-11-20',
          status: '已确认',
          lines: [{ productId: product.id, productName: product.name, specification, quantity: 10, unit: '只', unitPriceCents: 100 }],
        }),
      );
    const deliver = (order: { id: number; lines: { id: number }[] }) =>
      flow.save('delivery', { date: '2026-11-10', customerId: customer.id, lines: [{ orderId: order.id, orderLineId: order.lines[0].id, stockId: item.id, quantity: '1' }] }, actor);
    const wrong = orderFor('500x400'),
      right = orderFor('600x400');
    // 提示说清哪一项不一样：两边的尺寸按同一种写法并排
    assert.throws(
      () => deliver(wrong),
      /订单 \S+ 的“虚构隔板”规格和产品现在的不一样，订单明细写的是 500 × 400，产品现在是 600 × 400 mm，请核对这张订单的明细。/,
    );
    assert.equal(deliver(right).status, 'draft');
    const reread = (id: number) => {
      const o = trackedOrder(store, id);
      assert.ok(o, '订单还在');
      return o;
    };
    assert.equal(deliveryCandidates(item, customer.id, [reread(wrong.id)]).length, 0);
    assert.equal(deliveryCandidates(item, customer.id, [reread(right.id)]).length, 1);
    assert.equal(deliveryBlockers(item, [reread(wrong.id)])[0].kind, 'spec');
  } finally {
    store.close();
  }
});

test('产品规格文字：没填的不写占位，整个都没有时是空的；规格相同、不同的判断不受影响；对不上时说清差在哪一项', () => {
  const p = (patch: Record<string, unknown>) => productSchema.parse({ name: '虚构纸箱', ...patch });
  // 尺寸一项都没填、单位也没写：不写尺寸那一段，也不写“尺寸单位待确认”
  assert.equal(salesForOperations.specification(p({})), '');
  assert.equal(salesForOperations.specification(p({ dimensionUnit: 'mm' })), '');
  assert.equal(salesForOperations.specification(p({ material: 'K=A', flute: 'B' })), 'K=A / B');
  // 只填了部分的照实写：末尾没填的不写，中间没填的写“—”保住长 × 宽 × 高的位置；没写单位只写数字
  assert.equal(salesForOperations.specification(p({ length: 600, width: 400, dimensionUnit: 'mm' })), '600 × 400 mm');
  assert.equal(salesForOperations.specification(p({ length: 600, height: 240 })), '600 × — × 240');
  assert.equal(salesForOperations.specification(p({ length: 30, width: 20, height: 10, dimensionUnit: 'cm', material: '配纸', flute: 'B', requirements: '四色' })), '30 × 20 × 10 cm / 配纸 / B / 四色');
  // 规格相同、不同的判断照旧：只差排版的算相同，尺寸不同的算不同
  const full = salesForOperations.specification(p({ length: 270, width: 110, height: 240, dimensionUnit: 'mm', material: 'W=A', flute: 'E' }));
  assert.equal(sameSpecification(full, '270*110*240'), true);
  assert.equal(sameSpecification(full, '270×110×240mm W=A'), true);
  assert.equal(sameSpecification(full, '260*110*240'), false);
  assert.equal(sameSpecification('300*200*150MM', '300x200x150mm'), true, '单位大小写不算不同');
  assert.equal(sameSpecification('K=A BC楞', 'K=K BC楞'), false, '材质不同还是要拦');
  // 比较两段规格时横线可能是编号的一部分，去掉会把不同规格算成同一个
  assert.equal(sameSpecification('1-12', '11-2'), false, '“1-12”和“11-2”不是同一规格');
  assert.equal(sameSpecification('A-11', 'A1-1'), false, '“A-11”和“A1-1”不是同一规格');
  assert.equal(sameSpecification(salesForOperations.specification(p({ length: 600, width: 400, dimensionUnit: 'mm' })), '600x400'), true);
});

test('按订单排送货：规格对不上被拦下的行只在“对不上”里说原因，不再算进“没有库存”', () => {
  const stock = { id: 7, productId: 1, length: 270, width: 110, height: 240, dimensionUnit: 'mm', specification: '270 × 110 × 240 mm / W=A / E', availableUnits: 500_000 };
  const order = (specification: string) => ({
    id: 1,
    number: '虚构单1',
    customerId: 1,
    status: '已确认',
    deliveryDate: '2026-11-20',
    lines: [{ id: 11, productId: 1, productName: '虚构彩箱', specification, quantity: 1000, remainingQuantity: 1000, unit: '只' }],
  });
  const blocked = planOrderDelivery([order('260×110×240')], [stock]);
  assert.deepEqual([blocked.groups.length, blocked.missing.length], [0, 0], '规格对不上：不排，也不说成没有库存');
  assert.equal(deliveryBlockers(stock, [order('260×110×240')])[0].text, '规格和产品现在的不一样，订单明细写的是 260 × 110 × 240，产品现在是 270 × 110 × 240 mm，请核对这张订单的明细');
  // 规格对得上、只是库存不够的，照旧说还差多少
  const short = planOrderDelivery([order('270*110*240')], [stock]);
  assert.deepEqual(short.groups[0].lines.map((l) => l.quantity), ['500']);
  assert.deepEqual(short.missing.map((m) => m.quantity), ['500']);
});
test('订单下一步：规格和产品现在的对不上的明细，不算“有库存可发”、不提示排产，说清要核对订单明细（和送货同一个判断）', () => {
  const stock = { id: 7, productId: 1, length: 270, width: 110, height: 240, dimensionUnit: 'mm', specification: '270 × 110 × 240 mm / W=A / E', availableUnits: 500_000 };
  const other = { id: 8, productId: 2, length: 300, width: 200, height: 150, dimensionUnit: 'mm', specification: '300 × 200 × 150 mm', availableUnits: 200_000 };
  const order = (specification: string) => ({
    id: 1,
    number: '虚构单1',
    customerId: 1,
    status: '已确认',
    deliveryDate: '2026-11-20',
    materialProgress: 'none' as const,
    lines: [
      { id: 11, productId: 1, productName: '虚构彩箱', specification, quantity: 100, remainingQuantity: 100, unit: '只' },
      { id: 12, productId: 2, productName: '虚构外箱', specification: '300*200*150', quantity: 100, remainingQuantity: 100, unit: '只' },
    ],
  });
  const related = { tasks: [], stocks: [stock, other], deliveries: [], purchases: [] };
  const wrong = orderNextSteps(order('260×110×240'), related);
  // 对得上的那种照常“有库存可发”，对不上的不算
  const ship = wrong.steps.find((s) => s.kind === 'delivery');
  assert.equal(ship?.detail, '虚构外箱 有库存可发');
  assert.ok(!wrong.steps.some((s) => s.kind === 'schedule'), '对不上的不提示排产：做出来还是产品现在的规格');
  assert.deepEqual(
    wrong.lines.map((l) => [l.name, l.available]),
    [
      ['虚构彩箱', '0'],
      ['虚构外箱', '200'],
    ],
  );
  assert.deepEqual(wrong.notes, [
    '虚构彩箱：规格和产品现在的不一样，订单明细写的是 260 × 110 × 240，产品现在是 270 × 110 × 240 mm，请核对这张订单的明细，核对好之前送不了货',
  ]);
  // 规格对得上：两种都有库存可发，没有提醒
  const right = orderNextSteps(order('270*110*240'), related);
  assert.equal(right.steps.find((s) => s.kind === 'delivery')?.detail, '虚构彩箱、虚构外箱 有库存可发');
  assert.deepEqual(right.notes, []);
  // 工作台传的库存只有分到的数量、没有规格：不比，照旧（和 specificationMismatch 的规则一样，缺规格不拦）
  const bare = orderNextSteps(order('260×110×240'), { ...related, stocks: [{ productId: 1, availableUnits: 500_000 }, { productId: 2, availableUnits: 200_000 }] });
  assert.equal(bare.steps.find((s) => s.kind === 'delivery')?.detail, '虚构彩箱、虚构外箱 有库存可发');
});

test('库存品尺寸文字和 specification() 的尺寸段完全一样：没写单位只写数字，不写“尺寸单位待确认”', () => {
  const cases: Parameters<typeof formatStockSize>[0][] = [
    {},
    { dimensionUnit: 'mm' },
    { length: 600, width: 400, dimensionUnit: 'mm' },
    { length: 600, height: 240 },
    { length: 600 },
    { length: 80, width: 60, dimensionUnit: 'cm' },
  ];
  // 两边是同一段写法（formatStockSize 直接调 specification）；产品资料只收 mm / cm，单位都用这两种写法比
  for (const c of cases) assert.equal(formatStockSize(c), salesForOperations.specification(productSchema.parse({ name: '虚构纸板', ...c })), JSON.stringify(c));
  assert.equal(formatStockSize({ length: 600, height: 240 }), '600 × — × 240');
  assert.equal(formatStockSize({ length: 800, width: 600 }), '800 × 600');
});

test('按产品取成品库存品：直接调用', () => {
  const items = [
    { id: 1, kind: 'raw', productId: null },
    { id: 2, kind: 'finished', productId: 5 },
    { id: 3, kind: 'finished', productId: 5 },
  ];
  // 同一个产品万一有两条，取先出现的那条（和 find 一样）；原材料不算
  assert.equal(operationsParts.finishedStockByProduct(items).get(5)?.id, 2);
  assert.equal(operationsParts.finishedStockByProduct(items).size, 1);
  assert.equal(stockByProduct([{ id: 8, productId: 6 }]).get(6)?.id, 8);
});
