// 已安排（modules/flow/server/rules/operations-facts.ts 的 reservedUnits）：只算没归档的待核对送货、完工单；
// 排除归档按主键查，不把全部归档单据的编号读出来（归档多了以后每次写入都要多读几万行）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reservedUnits } from '../server/rules/operations-facts.js';
import { flowFixture } from '../../../tests/support/flow-fixture.js';
import { readsOf } from '../../../tests/support/sql-reads.js';

const ALL_ARCHIVED_IDS = /SELECT record_id FROM record_lifecycle WHERE entity=\?$/;

test('已安排只算没归档的待送货单，排除归档不整份读归档编号', () => {
  const f = flowFixture();
  try {
    f.stockIn('100');
    const order = f.order(100);
    const line = { orderId: order.id, orderLineId: order.lines[0].id, stockId: f.finished.id };
    const shipped = f.confirm('delivery', { customerId: f.customer.id, lines: [{ ...line, quantity: '30' }] });
    f.store.markArchived('flow_delivery', shipped.id, 'fictional-archiver');
    f.draft('delivery', { customerId: f.customer.id, lines: [{ ...line, quantity: '20' }] });
    const shelved = f.draft('delivery', { customerId: f.customer.id, lines: [{ ...line, quantity: '5' }] });
    f.store.markArchived('flow_delivery', shelved.id, 'fictional-archiver');
    const some = readsOf(f.store, () => reservedUnits(f.store, [f.finished.id]));
    assert.deepEqual([...some.result], [[f.finished.id, 20000]]);
    const all = readsOf(f.store, () => reservedUnits(f.store));
    assert.equal(all.result.get(f.finished.id), 20000);
    assert.deepEqual([...some.seen, ...all.seen].filter((sql) => ALL_ARCHIVED_IDS.test(sql.trim())), []);
  } finally {
    f.store.close();
  }
});
