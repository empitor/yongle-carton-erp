// 登记完工和外键：外键在每句写入时当场检查（预演里也一样），登记完工不再事后把整库外键查一遍（那一句随库变大线性变慢）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inSavepoint, rehearse } from '../../core/server/index.js';
import { actor } from '../../../tests/support/actor-fixture.js';
import { completionFixture } from './completion-fixture.js';

const FOREIGN_KEY_FAILED = /FOREIGN KEY constraint failed/;

test('库里别处有一条和这次无关的坏外键时，登记完工（预览和正式登记）照常成功', () => {
  const f = completionFixture();
  try {
    const unrelated = f.base.product({ name: '虚构无关纸箱' });
    // 模拟升级前留下的老问题：关掉外键写一条指向不存在产品的父产品
    f.store.db.exec('PRAGMA foreign_keys=OFF');
    f.store.db.prepare('UPDATE products SET parent_product_id=? WHERE id=?').run(999999, unrelated.id);
    f.store.db.exec('PRAGMA foreign_keys=ON');
    assert.notDeepEqual(f.store.db.prepare('PRAGMA foreign_key_check').all(), []);
    const input = f.input();
    const preview = f.completion.preview(input, actor);
    const done = f.completion.execute({ input, previewDigest: preview.previewDigest }, actor);
    assert.equal(done.results.length, 2);
    assert.deepEqual(done.results.map((r) => f.flow.get(r.productionId).status), ['confirmed', 'confirmed']);
  } finally {
    f.store.close();
  }
});

test('写入时引用不存在的记录被外键当场拦下：正式写入和预演里都一样，登记完工之后外键检查仍开着、没有延后', () => {
  const f = completionFixture();
  try {
    const task = f.tasks[0];
    const refMissingOrder = () => f.store.db.prepare('INSERT INTO flow_refs(document_id,order_id) VALUES(?,?)').run(task.id, 999999);
    assert.throws(() => inSavepoint(f.store.db, refMissingOrder), FOREIGN_KEY_FAILED);
    assert.throws(() => rehearse(f.store.db, refMissingOrder), FOREIGN_KEY_FAILED);
    const input = f.input();
    f.completion.execute({ input, previewDigest: f.completion.preview(input, actor).previewDigest }, actor);
    assert.equal(f.store.db.prepare('PRAGMA foreign_keys').get()?.foreign_keys, 1);
    assert.equal(f.store.db.prepare('PRAGMA defer_foreign_keys').get()?.defer_foreign_keys, 0);
    // 建表里没有延后到提交才查的外键：事后整库检查查不出这次写入的新问题
    const deferred = f.store.db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND sql LIKE '%DEFERRABLE%'").all();
    assert.deepEqual(deferred, []);
  } finally {
    f.store.close();
  }
});
