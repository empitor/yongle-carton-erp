// 核对按编号加载数据时，首次读取、同一条重读和无需读取的状态。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadStatus } from '../web/data-hooks.js';

test('同一条重读期间只标为重读，换一条标为首次读取，没有编号就不读', () => {
  assert.deepEqual(loadStatus({ key: '7', revision: 0 }, '7', 1), { loading: false, reloading: true });
  assert.deepEqual(loadStatus({ key: '7', revision: 1 }, '7', 1), { loading: false, reloading: false });
  assert.deepEqual(loadStatus({ key: '7', revision: 1 }, '8', 1), { loading: true, reloading: false });
  assert.deepEqual(loadStatus({ key: null, revision: 0 }, null, 1), { loading: false, reloading: false });
});
