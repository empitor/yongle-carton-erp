// 每日清理里的空间回收分小段做：一段只还给定页数，段间让出事件循环，碰上事务就停、留到下一次。
import assert from 'node:assert/strict';
import type { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { Store } from '../server/index.js';
import { reclaimSpace } from '../schema/index.js';
import { one, workspace } from '../../../tests/support/schema-fixture.js';

/** 一段最多还的页数：modules/core/schema/pragmas.ts 的 RECLAIM_STEP_SQL 里写死的那个数 */
const STEP = 512;
const freelist = (db: DatabaseSync) => Number(one(db, 'freelist_count'));

/** 写入四千行约 4KB 的虚构内容再删掉（一行约占一页），返回空出来多少页。用自己的临时表，不依赖业务表 */
function fillAndDelete(db: DatabaseSync) {
  db.exec('CREATE TABLE fictional_bulk(id INTEGER PRIMARY KEY, body TEXT NOT NULL)');
  const insert = db.prepare('INSERT INTO fictional_bulk(body) VALUES(?)');
  db.exec('BEGIN');
  for (let i = 0; i < 4000; i++) insert.run('x'.repeat(4000));
  db.exec('COMMIT');
  db.exec('DELETE FROM fictional_bulk');
  return freelist(db);
}

test('空闲页分段还：一段不超过给定页数，段间让出事件循环，最后还的总数等于原来的空闲页数', async () => {
  const w = workspace('erp-reclaim-steps-');
  const store = new Store(w.path);
  let watching = true;
  try {
    const free = fillAndDelete(store.db);
    assert.ok(free > STEP * 4, `空闲页 ${free} 页，够分好几段`);
    // 回收开始之前排一个一直跟着排的回调：每次轮到它就记一下当时的空闲页数
    const seen: number[] = [];
    const watch = () => {
      if (!watching) return;
      seen.push(freelist(store.db));
      setImmediate(watch);
    };
    setImmediate(watch);
    const reclaimed = await reclaimSpace(store.db);
    watching = false;
    assert.equal(reclaimed, free, '返回的总数就是原来的空闲页数');
    assert.equal(freelist(store.db), 0);
    assert.ok(seen[0] > 0, '开始前排的回调在回收完成之前就轮到了：中间让出过事件循环');
    const samples = [free, ...seen.filter((n) => n > 0), 0];
    for (let i = 1; i < samples.length; i++)
      assert.ok(samples[i - 1] - samples[i] <= STEP, `一段最多还 ${STEP} 页：${samples[i - 1]} → ${samples[i]}`);
    assert.ok(samples.length - 1 >= free / STEP, `分了 ${samples.length - 1} 段`);
    assert.deepEqual(store.db.prepare('PRAGMA quick_check').all().map((row) => ({ ...row })), [{ quick_check: 'ok' }]);
  } finally {
    watching = false;
    store.close();
    w.close();
  }
});

test('空闲页分段还：段与段之间有人开了事务就停下，返回已还的页数，库不出错，下一次接着还完', async () => {
  const w = workspace('erp-reclaim-busy-');
  const store = new Store(w.path);
  try {
    const db = store.db;
    const free = fillAndDelete(db);
    const reclaiming = reclaimSpace(db);
    // 回收已经开始：第一段之后有人开了事务（助手执行方案时保存点会跨着 await 开着）
    setImmediate(() => db.isOpen && db.exec('BEGIN'));
    const reclaimed = await reclaiming;
    assert.ok(reclaimed > 0 && reclaimed < free, `停在中间：还了 ${reclaimed} / ${free} 页`);
    assert.ok(db.isTransaction);
    assert.equal(freelist(db), free - reclaimed, '返回的就是真还了的页数');
    db.exec('ROLLBACK');
    assert.deepEqual(db.prepare('PRAGMA quick_check').all().map((row) => ({ ...row })), [{ quick_check: 'ok' }]);
    assert.equal(await reclaimSpace(db), free - reclaimed, '下一次接着还完');
    assert.equal(freelist(db), 0);
  } finally {
    store.close();
    w.close();
  }
});
