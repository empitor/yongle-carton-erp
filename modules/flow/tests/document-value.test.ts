// 送货一行的精确金额（modules/flow/server/documents/document-value.ts 的 deliveryLineExact）：数量小数超过三位不算出金额，报中文错。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deliveryLineExact } from '../server/documents/document-value.js';

test('送货一行：数量最多三位小数，乘单价精确到七位；超过三位报“数量单位无法换算”', () => {
  assert.equal(deliveryLineExact('1.234', '1.0000'), '1.2340000');
  assert.throws(() => deliveryLineExact('1.2345', '1.0000'), /数量单位无法换算/);
});
