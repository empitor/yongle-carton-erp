// 插座 operationsForAdmin 交给数据管理接给别家适配的金额合计（客户产品订单的订单汇总要）。
// 重写采购库存时靠这些测试判断插座有没有接对。只经出口拿插座值。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { operationsForAdmin } from '../../server/index.js';

test('sumMoney：金额文字精确相加；有一个没定价合计就是 null', () => {
  assert.equal(operationsForAdmin.sumMoney(['1.25', '2.005']), '3.2550000', '按金额的统一写法给');
  assert.equal(operationsForAdmin.sumMoney(['1', null]), null);
});
