// 识别导入投影成订单校验没过时的说法（modules/import/server/standard-order.ts 的 orderProblems）：和全站一个写法（userError），
// 明细说“明细第1项的数量：……”，识别表才有的栏位按识别表的叫法。全部是虚构数据，只用内存库
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Store } from '../../core/server/index.js';
import { projectOrder } from '../server/standard-order.js';
import { draftFromForm, orderFormSchema } from '../server/order-form.js';

test('订单校验没过：明细按“明细第N项的栏目：提示”说，和全站报错一个写法，不再是“第N项栏目”', () => {
  const store = new Store(':memory:');
  try {
    const form = {
      header: { buyerName: '虚构客户', orderDate: '2026-10-25', deliveryDate: '2026-11-01', currency: 'CNY' },
      lines: [{ productName: '虚构纸箱', quantity: null, unit: '只', unitPrice: '1.3900' }],
    };
    const d = draftFromForm(orderFormSchema.parse(form)),
      draft = { ...d, lines: d.lines.map((fields, i) => ({ id: 'line-' + i, fields })) };
    const issues = projectOrder(store, draft, undefined).issues.join('；');
    assert.match(issues, /明细第1项的数量：/);
    assert.doesNotMatch(issues, /(^|；)第1项数量/);
    assert.doesNotMatch(issues, /[。.]；/);
  } finally {
    store.close();
  }
});
