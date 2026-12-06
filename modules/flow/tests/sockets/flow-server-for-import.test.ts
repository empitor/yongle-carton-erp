// 插座 flowServerForImport：识别导入存送货单原件、写识别结果、关联到货单时读单据。重写单据流转时靠这些测试判断插座有没有接对。
// 只经出口拿插座值；全部是虚构数据、内存库。
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { AppError } from '../../../core/server/index.js';
import { flowReads, flowServerForImport } from '../../server/index.js';
import { flowFixture } from '../../../../tests/support/flow-fixture.js';
import { actor } from '../../../../tests/support/actor-fixture.js';
import { must } from '../../../../tests/support/read-result.js';

test('存原件、改写识别结果：读回来是存的文件和内容', () => {
  const f = flowFixture();
  const id = randomUUID();
  flowServerForImport.insertSource(f.store, {
    id, kind: 'arrival', fileName: '虚构送货单.png', hash: 'c'.repeat(64), format: 'png', bytes: new Uint8Array([7, 8]),
    document: { result: null }, actor,
  });
  assert.deepEqual([...must(flowReads.arrivalSourceFile(f.store, id), '原件').bytes], [7, 8]);
  flowServerForImport.updateSourceDocument(f.store, id, { result: null, recognizedAt: '2026-10-27T00:00:00.000Z' });
  assert.equal(must(flowReads.arrivalSourceFile(f.store, id), '原件').document.recognizedAt, '2026-10-27T00:00:00.000Z');
});

test('按编号读单据：种类和状态照存的；没有的编号报 404', () => {
  const f = flowFixture();
  const arrival = f.arrive('虚构送货单-02', '5');
  const read = flowServerForImport.document(f.store, arrival.id);
  assert.deepEqual([read.kind, read.status, read.number], ['arrival', 'confirmed', arrival.number]);
  assert.throws(() => flowServerForImport.document(f.store, 999999), (error) => error instanceof AppError && error.status === 404);
});
