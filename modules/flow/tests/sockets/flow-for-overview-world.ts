// 单据流转几份读法验收测试共用的一套单据（flowForOverview、flowForAdmin、flowForFinanceFacts、flowForImport 的读法）：
// 真实单据服务到货、安排生产、完工、送货、撤销（虚构数据、内存库）。
import { businessFixture } from '../../../../tests/support/flow-fixture.js';

/** 纸板到货 100 张（已生效）；又到货 30 张后撤销；任务 50 只、完工 20 只；送 5 只（已出库）；一张还没核对的到货单 */
export function documentsWorld() {
  const f = businessFixture();
  const arrived = f.arrival('100');
  const undone = f.arrival('30');
  f.flow.reverse(undone.id, { version: f.flow.get(undone.id).version, reason: '虚构撤销', acknowledged: true }, f.actor);
  const task = f.task('50');
  const made = f.production(task.id, '20');
  const sent = f.confirm('delivery', {
    customerId: f.customer.id,
    lines: [{ orderId: f.order.id, orderLineId: f.order.lines[0].id, stockId: f.finished.id, quantity: '5' }],
  });
  const draft = f.flow.save('arrival', {
    date: '2026-10-27', supplierId: f.supplier.id, reference: '虚构待核对',
    lines: [{ stockId: f.raw.id, item: { name: f.raw.name, unit: '张' }, quantity: '1' }],
  }, f.actor);
  return { f, db: f.store.db, store: f.store, arrived, undone, task, made, sent, draft };
}
