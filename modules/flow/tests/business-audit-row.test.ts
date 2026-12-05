// 记一条业务审计（modules/core/server/records/audit.ts 的 audit）：business_audit 的每一列照传入的写，明细按 JSON 存。内存库、虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import '../server/index.js';
import { audit, viaEntry, Store } from '../../core/server/index.js';
import { AUDIT_SOURCE } from '../../core/shared/index.js';
import { pageActor } from '../../../tests/support/actor-fixture.js';
import { auditRows } from '../../core/tests/core-support-fixture.js';

const NOW = '2026-11-15T03:04:05.678Z';
const maker = pageActor({ id: 'audit-row-fixture', name: '虚构审计员', permissions: [] });

test('记审计：时间、账号、来源、动作、对象、编号照传入的写，明细按 JSON 存，不挂在记录上的编号为空', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(NOW) });
  const store = new Store(':memory:');
  try {
    const detail = { before: { name: '虚构甲' }, after: { name: '虚构乙' }, reason: '改名' };
    audit(store, maker, { action: 'update', entity: 'customers', id: 7, document: detail });
    audit(store, viaEntry(maker, AUDIT_SOURCE.assistant), { action: 'execute', entity: 'assistant_previews', id: null, document: {} });
    const rows = auditRows(store, { actorId: maker.id }).map(({ at, actor_id, actor_name, source, action, entity, record_id, document }) => ({
      at,
      actor_id,
      actor_name,
      source,
      action,
      entity,
      record_id,
      document,
    }));
    assert.deepEqual(rows, [
      {
        at: NOW,
        actor_id: maker.id,
        actor_name: maker.name,
        source: AUDIT_SOURCE.page,
        action: 'update',
        entity: 'customers',
        record_id: 7,
        document: JSON.stringify(detail),
      },
      {
        at: NOW,
        actor_id: maker.id,
        actor_name: maker.name,
        source: AUDIT_SOURCE.assistant,
        action: 'execute',
        entity: 'assistant_previews',
        record_id: null,
        document: '{}',
      },
    ]);
  } finally {
    store.close();
  }
});
