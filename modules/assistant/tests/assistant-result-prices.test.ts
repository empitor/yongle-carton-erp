// 交给模型的命令结果里，精确单价和精确金额去掉多余的 0、至少两位小数（plainPrice：1.5000 → 1.50、276.5500 → 276.55）：
// 模型照着结果说话，结果里是“1.5000”回复里就会说“1.5000 元”。假 DeepSeek、内存库、虚构数据。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localAdministratorActor } from '../../core/server/index.js';
import { businessBase } from '../../../tests/support/business-base-fixture.js';
import { assistantFixture } from '../../../tests/support/assistant-fixture.js';
import { toolResultSent } from '../../../tests/support/fake-deepseek.js';
import { actor, superActor } from '../../../tests/support/actor-fixture.js';
import { plainExactValues } from '../server/chat/result-prices.js';

test('查产品和订单：交给模型的单价写成 1.50、2.7655，订单金额写成 276.55，不是 1.5000、276.5500', async () => {
  const f = assistantFixture();
  try {
    const base = businessBase(localAdministratorActor(superActor()), f.store);
    const customer = base.customer({ name: '虚构客户', phone: '222' });
    const product = base.product({ name: '虚构纸箱', priceCents: 150, priceExact: '1.5' });
    const order = base.order(customer, [base.line(product, 100, { unitPriceCents: 277, unitPriceExact: '2.7655' })]);
    f.replies.push(
      { message: '查产品', toolCalls: [{ name: 'records.get', args: { module: 'products', id: product.id } }] },
      { message: '查订单', toolCalls: [{ name: 'records.get', args: { module: 'orders', id: order.id } }] },
      { message: '查到了。', toolCalls: [] },
    );
    await f.say(f.manager.create(actor).id, '虚构纸箱多少钱');
    const calls = f.fake.chatCalls();
    // 第二次问模型时带着查产品的结果，第三次带着查订单的结果
    const productSent = JSON.stringify(toolResultSent(calls.slice(0, 2), 'records.get'));
    const orderSent = JSON.stringify(toolResultSent(calls, 'records.get'));
    assert.match(productSent, /"priceExact":"1\.50"/);
    assert.match(orderSent, /"unitPriceExact":"2\.7655"/, '四位都有效的照原样');
    assert.match(orderSent, /"totalAmountExact":"276\.55"/, '100 × 2.7655');
    assert.doesNotMatch(productSent + orderSent, /Exact":"-?\d+\.\d*0{2}"/, '模型看不到补了零的单价和金额');
  } finally {
    f.close();
  }
});

test('plainExactValues：只换精确单价、精确金额那几个键里是数的文字，别的原样，不改传进来的值', () => {
  const given = {
    priceExact: '2.0000',
    totalAmountExact: '1234.5000',
    lines: [
      { unitPriceExact: '10.7000', quantity: '1.5000', amountExact: '16.0500000' },
      { unitPriceExact: null, amountExact: '-3.2000000' },
    ],
    notes: '单价 1.5000',
    bad: { priceExact: '不是数', amountExact: '1,000.00' },
  };
  assert.deepEqual(plainExactValues(given), {
    priceExact: '2.00',
    totalAmountExact: '1234.50',
    lines: [
      { unitPriceExact: '10.70', quantity: '1.5000', amountExact: '16.05' },
      { unitPriceExact: null, amountExact: '-3.20' },
    ],
    notes: '单价 1.5000',
    bad: { priceExact: '不是数', amountExact: '1,000.00' },
  });
  assert.equal(given.priceExact, '2.0000', '原值没被改');
});
