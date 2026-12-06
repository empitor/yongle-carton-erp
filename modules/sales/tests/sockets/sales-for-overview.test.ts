// 插座 salesForOverview（服务端，插座在 modules/sales/server/sockets/sales-for-overview.ts）：订单关联记录里的唛头，
// 经营概况读地址参数。前端 salesWebForOverview 的验收在 sales-web-for-overview.test.ts。
// 重写客户产品订单时靠这些测试判断插座有没有接对。全部是虚构数据，只用内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { salesForOverview } from '../../server/index.js';
import { actor } from '../../../../tests/support/actor-fixture.js';
import { businessBase } from '../../../../tests/support/business-base-fixture.js';

test('productMarks：这几个产品下挂的唛头（去重、按编号排），空的不读', () => {
  const base = businessBase(actor);
  try {
    const box = base.product({ name: '虚构唛头纸箱甲' });
    const other = base.product({ name: '虚构唛头纸箱乙' });
    const at = '2026-10-01T00:00:00.000Z';
    base.store.db.prepare('INSERT INTO mark_files(sha256,size,mime,file_name,content) VALUES(?,?,?,?,?)')
      .run('a'.repeat(64), 4, 'application/pdf', '虚构唛头.pdf', new Uint8Array([37, 80, 68, 70]));
    const add = base.store.db.prepare(`INSERT INTO product_marks(product_id,file_sha256,page,title,source_kind,source_ref,created_by,created_at,updated_at,version)
      VALUES(?,?,1,?,'manual',NULL,?,?,?,1)`);
    add.run(box.id, 'a'.repeat(64), '虚构正面', actor.id, at, at);
    add.run(other.id, 'a'.repeat(64), '虚构侧面', actor.id, at, at);
    const marks = salesForOverview.productMarks(base.store, [box.id, box.id]);
    assert.deepEqual(marks.map((m) => [m.productId, m.title, m.fileName]), [[box.id, '虚构正面', '虚构唛头.pdf']]);
    assert.equal(salesForOverview.productMarks(base.store, [other.id, box.id]).length, 2);
    assert.deepEqual(salesForOverview.productMarks(base.store, []), []);
  } finally {
    base.store.close();
  }
});

test('listFields：地址参数原样收成键值，不是对象就报错', () => {
  assert.deepEqual(salesForOverview.listFields({ customerId: '12', range: 'custom' }), { customerId: '12', range: 'custom' });
  assert.throws(() => salesForOverview.listFields('customerId=12'));
});
