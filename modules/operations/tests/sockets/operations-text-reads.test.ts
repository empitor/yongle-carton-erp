// 插座 operationsTextReads 的验收测试（插座在 modules/operations/web/sockets/operations-text-reads.ts）：只经 modules/operations/web/index.ts 拿插座值。
// 几家前端写金额：千分位、两位小数起、去掉多余尾零，空的和算不出来的写“待定”。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { operationsTextReads } from '../../web/index.js';

test('金额：千分位、两位小数起、多余尾零去掉；空的、算不出来的写待定', () => {
  const { amountText } = operationsTextReads;
  assert.equal(amountText('1157.5000000'), '1,157.50');
  assert.equal(amountText(3), '3.00');
  assert.equal(amountText('0.1543125'), '0.1543125');
  assert.equal(amountText(null), '待定');
  assert.equal(amountText(undefined), '待定');
  assert.equal(amountText(''), '待定');
  assert.equal(amountText('虚构'), '待定');
});
