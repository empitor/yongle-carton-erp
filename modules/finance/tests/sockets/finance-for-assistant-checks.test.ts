// 插座 financeForAssistant 给助手系统体检的三样：库存和账面价值的对比、补扫的自检、内容读不出来的来源。
// 重写财务时靠这些测试判断插座有没有接对。全部是虚构数据，只用内存库。
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { financeForAssistant } from '../../server/index.js';
import { flowChanges } from '../../../flow/tests/flow-changes-fixture.js';
import { clerk, flowFixture } from '../../../../tests/support/flow-fixture.js';

/** 一张已出库的送货单；ship() 再出一张 */
function shippedScene(t: TestContext) {
  t.mock.method(console, 'error', () => {});
  const f = flowFixture(clerk);
  t.after(() => f.store.close());
  f.stockIn('50');
  const order = f.order(20);
  const ship = () =>
    f.confirm('delivery', {
      customerId: f.customer.id,
      lines: [{ orderId: order.id, orderLineId: order.lines[0].id, stockId: f.finished.id, quantity: '5' }],
    });
  return { f, shipped: ship(), ship, changes: flowChanges(f.store, clerk) };
}

test('财务没启用、没算过成本：库存和账面价值没有可比的，四项都是空的', (t) => {
  const { f } = shippedScene(t);
  assert.deepEqual(financeForAssistant.inventoryBook(f.store), {
    bookQuantity: [],
    bookValue: [],
    bookOddities: [],
    bookUnfinished: [],
  });
});

test('补扫的自检：对得上是空的；改动漏记了报出单号，之后改回全量对照、再核对对得上', (t) => {
  const { f, ship } = shippedScene(t);
  assert.deepEqual(financeForAssistant.sourceScan(f.store.db), [], '先对照一次记下');
  // 测试口子：拿掉单据的改动记号触发器，这以后出的单据记不上
  for (const op of ['I', 'U', 'D']) f.store.db.exec('DROP TRIGGER temp.trail_flow_documents_' + op);
  const missed = ship();
  assert.deepEqual(financeForAssistant.sourceScan(f.store.db), [missed.number]);
  assert.deepEqual(financeForAssistant.sourceScan(f.store.db), [], '改回全量对照');
});

test('内容读不出来的来源报种类和单号；在库里改好后不再报', (t) => {
  const { f, shipped, changes } = shippedScene(t);
  const sources = () => financeForAssistant.unreadableSources(f.store.db);
  assert.deepEqual(sources(), []);
  changes.tamper('flow_documents', shipped.id, '$.shippedAt', '虚构的坏时间');
  assert.deepEqual(sources(), [`送货单 ${shipped.number} 的内容`]);
  changes.tamper('flow_documents', shipped.id, '$.shippedAt', shipped.shippedAt);
  assert.deepEqual(sources(), []);
});
