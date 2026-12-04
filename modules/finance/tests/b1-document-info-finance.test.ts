// 完工单说明编辑不影响财务事件：改批次备注、操作人后再次同步，财务事件不新增、不算“来源改过”。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { financePermissions } from '../../core/shared/index.js';
import { documentCorrections } from '../../flow/server/index.js';
import { FinanceSettings } from '../server/base/settings.js';
import { FinanceEvents } from '../server/events/events.js';
import { pageActor } from '../../../tests/support/actor-fixture.js';
import { clerk, flowFixture } from '../../../tests/support/flow-fixture.js';
import { correctionFixture } from '../../../tests/support/receive-fixture.js';

test('完工单改批次备注、操作人后财务事件不新增、不算“来源改过”', () => {
  const f = flowFixture();
  correctionFixture(f, clerk);
  const production = f.confirm('production', {
    productId: f.product.id,
    finishedStockId: f.finished.id,
    goodQuantity: '20',
    operator: '虚构机长',
    notes: '虚构：用的国产纸',
    materials: [{ stockId: f.raw.id, issued: '5', returned: '0' }],
  });
  const maker = pageActor({ id: 'maker', name: '虚构财务', role: 'super_admin' as const, permissions: [...financePermissions, 'business:edit'] });
  new FinanceSettings(f.store).enable(maker, { period: '2026-10', taxpayer: 'general', version: 1, requestId: 'enable', rows: [] });
  const events = new FinanceEvents(f.store);
  const sync = () => {
    for (let i = 0; i < 10 && events.sync(maker).remaining; i++);
  };
  const snapshot = () =>
    f.store.db.prepare("SELECT id,status,version,source_hash FROM fin_events WHERE source_kind='production' AND source_id=? ORDER BY id").all(String(production.id));
  try {
    sync();
    const first = snapshot();
    documentCorrections.updateDocumentInfo(
      f.store,
      production.id,
      { expectedVersion: f.flow.get(production.id).version, notes: '虚构：这批压线浅', operator: '虚构二号机长' },
      clerk,
    );
    sync();
    assert.deepEqual(snapshot(), first, '财务事件原样');
  } finally {
    f.store.close();
  }
});
