// 数据管理保存和外键：连接开着 foreign_keys，每句写入当场按外键查（modules/core/server/storage/sqlite/connection.ts），
// 保存后不再整库跑 PRAGMA foreign_key_check——一年量单次 200 毫秒以上，还会把库里别处的老问题算成这次保存失败。内存库、虚构数据。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sales } from '../../sales/server/index.js';
import { forceProductParent } from '../../sales/tests/sales-support-fixture.js';
import { basics, command } from '../../../tests/support/data-management-fixture.js';
import { must } from '../../../tests/support/read-result.js';

test('库里别处有一条无关的坏外键：数据管理照常保存这次的修改', () => {
  const f = basics();
  try {
    // 造一条和这次保存无关的坏外键：产品的“附属于”指向不存在的产品（只能先关外键再写）
    forceProductParent(f.store, f.product.id, 999999);
    assert.equal(f.store.db.prepare('PRAGMA foreign_key_check').all().length, 1, '库里确实有一条坏外键');
    const customer = must(sales.records(f.store).customer(f.customer.id), '客户');
    f.service.execute(command('customers', 'update', [customer], { notes: '虚构维护备注' }), f.who, 's');
    assert.equal(must(sales.records(f.store).customer(f.customer.id), '客户').notes, '虚构维护备注');
  } finally {
    f.store.close();
  }
});

test('这次保存引用不存在的记录：当场拦下，什么都不改', () => {
  const f = basics();
  try {
    const product = must(sales.records(f.store).product(f.product.id), '产品');
    assert.throws(() => f.service.execute(command('products', 'update', [product], { parentProductId: 999999 }), f.who, 's'));
    assert.equal(must(sales.records(f.store).product(f.product.id), '产品').parentProductId ?? null, null);
    assert.deepEqual(f.store.db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally {
    f.store.close();
  }
});
