// 插座 flowForAdmin 的验收测试：记录搜索要的单据版本号、按往来单位找单据、原件文件名这一组（插座在 modules/flow/server/sockets/flow-for-admin.ts）。
// 只经出口拿插座值；真实单据服务到货、安排生产、完工、送货、撤销，原件按识别导入的存法存（虚构数据、内存库）。
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { flowForAdmin as reads, flowForImport } from '../../server/index.js';
import { actor } from '../../../../tests/support/actor-fixture.js';
import { must } from '../../../../tests/support/read-result.js';
import { documentsWorld } from './flow-for-overview-world.js';

test('版本号和单号：按种类、全部；还没核对的有版本号', () => {
  const w = documentsWorld();
  const versions = reads.documentVersions(w.store, 'arrival');
  assert.deepEqual(versions.map((v) => v.id), [w.arrived.id, w.undone.id, w.draft.id]);
  assert.equal(must(versions.find((v) => v.id === w.draft.id), '待核对').version, w.draft.version);
  assert.equal(reads.documentVersions(w.store).length, 6);
});

test('按往来单位找单据：引用这家客户、供应商的，单据上记的名字有这段文字的', () => {
  const w = documentsWorld();
  assert.deepEqual(reads.referencingDocuments(w.store, 'delivery', 'customer_id', [w.f.customer.id]), [w.sent.id]);
  assert.ok(reads.referencingDocuments(w.store, 'arrival', 'supplier_id', [w.f.supplier.id]).includes(w.arrived.id));
  assert.deepEqual(reads.referencingDocuments(w.store, 'delivery', 'customer_id', []), []);
  assert.deepEqual(reads.documentsByPartyName(w.store, 'delivery', '虚构'), [w.sent.id]);
  assert.deepEqual(reads.documentsByPartyName(w.store, 'arrival', '没有这家'), []);
});

test('原件的文件名：按原件编号查', () => {
  const w = documentsWorld();
  const id = randomUUID();
  flowForImport.insertSource(w.store, {
    id, kind: 'arrival', fileName: '虚构送货单二.png', hash: 'b'.repeat(64), format: 'png', bytes: new Uint8Array([1]), document: { result: null }, actor,
  });
  assert.deepEqual([...reads.sourceFileNames(w.store, [id, randomUUID()])], [[id, '虚构送货单二.png']]);
});
