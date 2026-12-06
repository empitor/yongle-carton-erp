// 插座 flowForFinanceFacts 的验收测试：单据和财务之间的约定 financeContract 这一组（插座在 modules/flow/server/sockets/flow-for-finance-facts.ts）。
// 只经出口拿插座值；真实单据服务到货、送货（虚构数据、内存库）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isRecord } from '../../../core/shared/index.js';
import { flowForFinanceFacts } from '../../server/index.js';
import { businessFixture } from '../../../../tests/support/flow-fixture.js';
import { must } from '../../../../tests/support/read-result.js';

const contract = flowForFinanceFacts.financeContract;

/** 纸板到货 100 张，完工 20 只后送 5 只（都已生效），读出库里存的原文 */
function stored() {
  const f = businessFixture();
  const arrived = f.arrival('100');
  f.production(f.task('50').id, '20');
  const sent = f.confirm('delivery', {
    customerId: f.customer.id,
    lines: [{ orderId: f.order.id, orderLineId: f.order.lines[0].id, stockId: f.finished.id, quantity: '5' }],
  });
  const texts = flowForFinanceFacts.documentTexts(
    f.store.db, [{ kind: 'arrival', id: String(arrived.id) }, { kind: 'delivery', id: String(sent.id) }], ['confirmed'],
  );
  const raw = (kind: string) => {
    const value: unknown = JSON.parse(must(texts.find((t) => t.kind === kind), kind).text);
    assert.ok(isRecord(value), kind);
    return value;
  };
  return { f, arrival: raw('arrival'), delivery: raw('delivery') };
}

test('单据内容结构：库里的原文按种类核对、带上种类；多出的栏目报错', () => {
  const w = stored();
  const doc = contract.documentSchema('delivery').parse(w.delivery);
  assert.equal(doc.kind, 'delivery');
  assert.equal(doc.customerId, w.f.customer.id);
  assert.throws(() => contract.documentSchema('delivery').parse({ ...w.delivery, 虚构多出: 1 }));
});

test('财务口径：四种来源；完整内容转过去只留财务点名的几项，和按口径结构解析的一样', () => {
  const w = stored();
  assert.deepEqual(Object.keys(contract.schemas).sort(), ['arrival', 'delivery', 'production', 'stock']);
  const content = contract.documentSchema('delivery').parse(w.delivery);
  const source = contract.toFinanceSource('delivery', content);
  assert.deepEqual(source, contract.schemas.delivery.parse(content));
  assert.equal(source.customerId, w.f.customer.id);
  assert.equal('notes' in source, false, '说明不是财务口径');
});

test('来源指纹：归“算”的栏目改了就变，说明改了不变', () => {
  const w = stored();
  const base = contract.fingerprint('arrival', w.arrival);
  assert.deepEqual(contract.fingerprint('arrival', { ...w.arrival, notes: '虚构改说明' }), base);
  assert.notDeepEqual(contract.fingerprint('arrival', { ...w.arrival, supplierId: Number(w.arrival.supplierId) + 1 }), base);
});

test('逐行理论金额：送货按数量乘单价，缺单价说缺价格；到货入库 0 张是 0，缺入库数量说缺数量', () => {
  assert.deepEqual(contract.deliveryLineValue({ unit: '只', quantity: '2', unitPriceExact: '1.5000' }), { exact: '3.0000000' });
  assert.deepEqual(contract.deliveryLineValue({ unit: '只', quantity: '2' }), { lacking: 'price', message: '缺少送货价格。' });
  assert.deepEqual(contract.arrivalLineValue({ stockedQuantity: '0' }), { exact: '0' });
  assert.deepEqual(contract.arrivalLineValue({}), { lacking: 'quantity', message: '缺少入库数量。' });
});
