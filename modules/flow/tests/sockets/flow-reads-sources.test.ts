// 插座 flowReads 的验收测试：到货原件、采购退货、送货单导出这一组（插座在 modules/flow/server/sockets/flow-reads.ts）。
// 只经出口拿插座值；真实单据服务到货、退货、送货，原件按识别导入的存法存（虚构数据、内存库）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { flowActions, flowReads as reads, flowServerForImport } from '../../server/index.js';
import { flowFixture } from '../../../../tests/support/flow-fixture.js';
import { actor } from '../../../../tests/support/actor-fixture.js';
import { must } from '../../../../tests/support/read-result.js';

test('到货原件：按编号、指纹、全部读，识别进度，文件和存的内容，文件名', () => {
  const f = flowFixture();
  const add = (id: string, hash: string, fileName: string) =>
    flowServerForImport.insertSource(f.store, {
      id, kind: 'arrival', fileName, hash, format: 'png', bytes: new Uint8Array([1, 2, 3]), document: { result: null }, actor,
    });
  const first = randomUUID(),
    second = randomUUID();
  add(first, 'a'.repeat(64), '虚构送货单一.png');
  add(second, 'b'.repeat(64), '虚构送货单二.png');
  flowServerForImport.updateSourceDocument(f.store, second, { result: null, lastError: { at: '2026-10-27T00:00:00Z', state: 'failed', message: '虚构失败' } });
  assert.deepEqual(reads.arrivalSources(f.store, { ids: [first] }).map((s) => [s.id, s.fileName, s.format]), [[first, '虚构送货单一.png', 'png']]);
  assert.deepEqual(reads.arrivalSources(f.store, { hash: 'b'.repeat(64) }).map((s) => s.lastError?.state), ['failed']);
  assert.equal(reads.arrivalSources(f.store, { all: true }).length, 2);
  assert.deepEqual(reads.arrivalSources(f.store, { ids: [] }), []);
  const states = reads.arrivalSourceStates(f.store, [first, second]);
  assert.deepEqual([states.get(first), states.get(second)], [
    { id: first, errorState: undefined, recognized: false },
    { id: second, errorState: 'failed', recognized: false },
  ]);
  const file = must(reads.arrivalSourceFile(f.store, first), '原件');
  assert.deepEqual([file.file_name, [...file.bytes], file.document.result], ['虚构送货单一.png', [1, 2, 3], null]);
  assert.equal(reads.arrivalSourceFile(f.store, randomUUID()), undefined);
  assert.deepEqual([...reads.sourceFileNames(f.store, [second])], [[second, '虚构送货单二.png']]);
});

test('采购退货：按编号或到货单圈、有没有已生效的退货、退货行', () => {
  const f = flowFixture();
  const arrived = f.arrive('虚构送货单-退', '10');
  assert.equal(reads.hasConfirmedReturn(f.store.db, arrived.id), false);
  const made = new flowActions.PurchaseReturns(f.store).create(actor, {
    arrivalId: arrived.id, date: '2026-10-28', reason: '虚构质量问题', requestId: randomUUID(), lines: [{ lineIndex: 0, quantity: '3' }],
  });
  const [row] = reads.returnRows(f.store.db, 'arrivalId', [arrived.id]);
  assert.deepEqual([row.arrivalId, row.status, row.number], [arrived.id, 'confirmed', made.number]);
  assert.deepEqual(reads.returnRows(f.store.db, 'id', [row.id], 'reversed'), []);
  assert.equal(reads.hasConfirmedReturn(f.store.db, arrived.id), true);
  assert.deepEqual(reads.readReturnLines(row), [{ lineIndex: 0, quantity: '3' }]);
});

test('送货单导出：单据、客户、每行带订单的资料；取消的送货单不能导出', () => {
  const f = flowFixture();
  const order = f.order(100);
  f.stockIn('50');
  const line = { orderId: order.id, orderLineId: order.lines[0].id, stockId: f.finished.id, quantity: '5' };
  const draft = f.draft('delivery', { customerId: f.customer.id, lines: [line] });
  const out = reads.deliveryForExport(f.store, draft.id);
  assert.deepEqual([out.record.id, out.customer?.name, out.lines.length, out.lines[0].orderNumber], [draft.id, f.customer.name, 1, order.number]);
  f.flow.cancel(draft.id, { version: draft.version, reason: '虚构取消', acknowledged: true }, actor);
  assert.throws(() => reads.deliveryForExport(f.store, draft.id), /不能导出/);
});
