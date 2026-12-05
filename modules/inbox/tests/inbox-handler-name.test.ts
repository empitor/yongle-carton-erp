// 收件详情的“处理人”显示名字（modules/inbox/server/service.ts 的 views）：库里只存账号编号，名字按装配给的读法查。
import { pageActor } from '../../../tests/support/actor-fixture.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../../core/server/index.js';
import { InboxService } from '../server/service.js';
import { ImportManager } from '../../import/server/index.js';

const actor = pageActor({ id: 'acc-1', name: '虚构业务员', permissions: ['business:edit'] });
const incoming = (externalId: string) => ({
  channel: 'manual' as const,
  externalId,
  kind: 'text' as const,
  text: '虚构消息',
  receivedAt: '2026-11-05T10:00:00Z',
});

test('处理过的收件带处理人的账号名；没处理的是 null；账号删了写“已删除的账号”', () => {
  const store = new Store(':memory:');
  let accounts = [{ id: 'acc-1', name: '虚构业务员' }];
  const service = new InboxService(store, ImportManager.importRecords(store), { listAccounts: () => accounts });
  try {
    const pending = service.ingest(incoming('a')),
      done = service.ingest(incoming('b'));
    service.setStatus(Number(done.id), { status: 'ignored', expectedVersion: done.version }, actor);
    assert.equal(service.get(Number(pending.id)).handledByName, null);
    const handled = service.get(Number(done.id));
    assert.equal(handled.handledBy, 'acc-1');
    assert.equal(handled.handledByName, '虚构业务员');
    assert.equal(service.list({ status: 'ignored' }).rows[0].handledByName, '虚构业务员');
    accounts = [];
    assert.equal(service.get(Number(done.id)).handledByName, '已删除的账号');
  } finally {
    store.close();
  }
});
