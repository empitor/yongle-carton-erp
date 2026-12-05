// 几类记录的归档标记一句读完（modules/core/server/storage/db.ts 的 archivedAmongEach）：
// 完工预览摘要（modules/flow/server/production/production-completion.ts）读生产任务、订单、产品、采购单、库存品五类，
// 单据版本号（modules/flow/server/documents/document-lookups.ts）读几种单据。
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { Actor } from '../../core/server/index.js';
import { flowEntity } from '../shared/index.js';
import { documentVersions } from '../server/documents/document-lookups.js';
import { ManualProductionCompletion } from '../server/production/production-completion.js';
import { pageActor } from '../../../tests/support/actor-fixture.js';
import { businessBase } from '../../../tests/support/business-base-fixture.js';
import { saveDoc } from '../../../tests/support/receive-fixture.js';
import { readsOf } from '../../../tests/support/sql-reads.js';

const actor: Actor = pageActor({ id: 'archive-operator', name: '虚构测试操作员', permissions: ['business:edit'] });
const archiveReads = (seen: string[]) => seen.filter((sql) => /\brecord_lifecycle\b/.test(sql));

function world() {
  const base = businessBase(actor), { store, flow } = base;
  const customer = base.customer({ name: '虚构归档客户' });
  const product = base.product({ name: '虚构归档纸箱' }),
    other = base.product({ name: '虚构无关纸箱' });
  const order = base.order(customer, [{ productId: product.id, quantity: 100, unitPriceCents: 100 }], { deliveryDate: '2026-10-30' });
  const board = base.raw({ name: '虚构归档纸板' }, { quantity: '100', date: '2026-10-01' });
  const task = saveDoc(flow, 'task', { productId: product.id, quantity: '3', unit: '只', date: '2026-10-02', plannedDate: '2026-10-02', orderIds: [order.id] }, actor);
  return { store, product, other, board, task };
}

test('完工预览摘要的归档标记一句读完：相关产品归档了要重新预览，无关产品归档了不用', () => {
  const { store, product, other, board, task } = world();
  try {
    const completion = new ManualProductionCompletion(store);
    const input = () => ({
      requestId: randomUUID(), taskIds: [task.id], date: '2026-10-03', operator: '虚构生产人员',
      allocation: 'shared-proportional' as const, materials: [{ stockId: board.id, unit: '张', issued: '3', returned: '0' }],
    });
    const execute = (v: ReturnType<typeof input>, previewDigest: string) => completion.execute({ input: v, previewDigest }, actor);
    // 摘要对不上时登记前就停下，这一趟只读了算摘要的那些
    let v = input();
    const stale = completion.preview(v, actor).previewDigest;
    store.markArchived('products', product.id, actor.id);
    const checked = readsOf(store, () => assert.throws(() => execute(v, stale), /已变化/));
    assert.equal(archiveReads(checked.seen).length, 1, archiveReads(checked.seen).join('\n'));
    store.unarchive('products', product.id);

    v = input();
    const current = completion.preview(v, actor).previewDigest;
    store.markArchived('products', other.id, actor.id);
    assert.equal(execute(v, current).verified, true);
  } finally {
    store.close();
  }
});

test('单据版本号带的归档标记按 flowEntity(种类) 一句读完', () => {
  const { store, task } = world();
  try {
    const versionOf = () => documentVersions(store).find((d) => d.id === task.id);
    assert.equal(versionOf()?.archived, 0);
    store.markArchived(flowEntity('task'), task.id, actor.id);
    const read = readsOf(store, versionOf);
    assert.equal(read.result?.archived, 1);
    assert.equal(archiveReads(read.seen).length, 1);
    assert.deepEqual(documentVersions(store, 'delivery'), []);
  } finally {
    store.close();
  }
});
