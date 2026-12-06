// 插座 flowForImport 的验收测试：到货原件和识别进度、到货单表头这一组（插座在 modules/flow/server/sockets/flow-for-import.ts）。
// 只经出口拿插座值；原件按识别导入的存法存，真实单据服务到货（虚构数据、内存库）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { flowForImport as reads } from '../../server/index.js';
import { flowFixture } from '../../../../tests/support/flow-fixture.js';
import { actor } from '../../../../tests/support/actor-fixture.js';
import { must } from '../../../../tests/support/read-result.js';
import { documentsWorld } from './flow-for-overview-world.js';

test('到货原件：按编号、指纹、全部读，识别进度，文件和存的内容', () => {
  const f = flowFixture();
  const add = (id: string, hash: string, fileName: string) =>
    reads.insertSource(f.store, {
      id, kind: 'arrival', fileName, hash, format: 'png', bytes: new Uint8Array([1, 2, 3]), document: { result: null }, actor,
    });
  const first = randomUUID(),
    second = randomUUID();
  add(first, 'a'.repeat(64), '虚构送货单一.png');
  add(second, 'b'.repeat(64), '虚构送货单二.png');
  reads.updateSourceDocument(f.store, second, { result: null, lastError: { at: '2026-10-27T00:00:00Z', state: 'failed', message: '虚构失败' } });
  assert.deepEqual(reads.arrivalSources(f.store, { ids: [first] }).map((s) => [s.id, s.fileName, s.format]), [[first, '虚构送货单一.png', 'png']]);
  assert.deepEqual(reads.arrivalSources(f.store, { hash: 'b'.repeat(64) }).map((s) => s.lastError?.state), ['failed']);
  assert.equal(reads.arrivalSources(f.store, { all: true }).length, 2);
  assert.deepEqual(reads.arrivalSources(f.store, { ids: [] }), []);
  const states = reads.arrivalSourceStates(f.store, [first, second]);
  assert.deepEqual([states.get(first), states.get(second)], [
    { id: first, errorState: undefined, recognized: false },
    { id: second, errorState: 'failed', recognized: false },
  ]);
  const file = must(reads.arrivalSourceFile(f.store, first), '原件');
  assert.deepEqual([file.file_name, [...file.bytes], file.document.result], ['虚构送货单一.png', [1, 2, 3], null]);
  assert.equal(reads.arrivalSourceFile(f.store, randomUUID()), undefined);
});

test('到货单的单号、状态和锁：已生效的锁着，待核对的没锁，找不到的不在里面', () => {
  const w = documentsWorld();
  const heads = reads.arrivalHeads(w.store, [w.arrived.id, w.draft.id, 999]);
  assert.deepEqual(must(heads.get(w.arrived.id), '已生效').locked, true);
  assert.deepEqual(must(heads.get(w.draft.id), '待核对').locked, false);
  assert.equal(heads.has(999), false);
});
