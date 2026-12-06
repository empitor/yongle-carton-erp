// 插座 lifecycleForSales：删除归档交给客户产品订单服务端的（本机管理员改订单前拍整库快照）。
// 重写删除归档时靠这些测试判断插座有没有接对。全部是虚构数据，只用内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Store } from '../../../core/server/index.js';
import { lifecycleForSales } from '../../server/index.js';

test('takeSnapshot：拍成了交回凭证，凭证只认拍它的那个业务库', () => {
  const store = new Store(':memory:'),
    other = new Store(':memory:');
  try {
    const snapshot = lifecycleForSales.takeSnapshot(store, 'fictional-sales');
    assert.equal(snapshot.covers(store), true);
    assert.equal(snapshot.covers(other), false);
  } finally {
    store.close();
    other.close();
  }
});
