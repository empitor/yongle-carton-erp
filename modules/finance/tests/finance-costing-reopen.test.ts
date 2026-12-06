// 反结账以后的成本重算：结账的月份重做不了，反结账后改了流水，结账检查提示成本要重做，重做撤回以后月份算过的成本
// （全部是虚构数据，只用内存库）。反结账后改工资、税费的见 finance-closing.test.ts
import { operationsForFlow, OperationsService } from '../../operations/server/index.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { FlowService } from '../../flow/server/index.js';
import { FinanceEvents } from '../server/events/events.js';
import { FinanceClosing } from '../server/reports/closing.js';
import { maker, fixture } from '../../../tests/finance/finance-costing-fixture.js';
import { businessChanges } from '../../../tests/support/business-changes-fixture.js';

test('反结账后改了已算成本月份的盘点数量：结账检查提示成本要重做，重做撤回以后月份的成本，按新数量算', () => {
  const f = fixture();
  try {
    const item = f.raw();
    f.receive(item);
    const flow = new FlowService(f.s);
    const version = operationsForFlow.stock(flow.store).items(true, item.id)[0].version;
    const counted = new OperationsService(flow.store).move(
      item.id,
      { action: 'adjust', quantity: '4', date: '2026-02-20', notes: '虚构盘点', expectedVersion: version, acknowledged: true, requestId: randomUUID() },
      maker,
    ).movementId;
    new FinanceEvents(f.s).sync(maker);
    f.cost('2026-02');
    f.cost('2026-03');
    // 2 月结账（只看成本，别的步骤不走：直接把期间记成已结账）
    f.s.db.prepare("INSERT INTO fin_periods(period,status) VALUES('2026-02','closed') ON CONFLICT(period) DO UPDATE SET status='closed'").run();
    const redo = () => f.costing.run(maker, { period: '2026-02', requestId: randomUUID(), redo: true });
    assert.throws(redo, /该会计期间已结账/, '结账的月份不能重做成本');
    const closing = new FinanceClosing(f.s);
    const closed = Number(f.s.db.prepare("SELECT version FROM fin_periods WHERE period='2026-02'").get()?.version);
    closing.reopen(maker, { period: '2026-02', version: closed, reason: '虚构改盘点', requestId: 'reopen' });
    assert.deepEqual(closing.check(maker, { period: '2026-02' }).steps.find((s) => s.key === 'jobs')?.stale ?? [], [], '没改之前不用重做');
    businessChanges(f.s, maker).reviseMovement(counted, { delta_units: -2000 });
    new FinanceEvents(f.s).sync(maker);
    const jobs = closing.check(maker, { period: '2026-02' }).steps.find((s) => s.key === 'jobs');
    assert.deepEqual(jobs && 'stale' in jobs ? jobs.stale.map((x) => x.kind) : null, ['costing'], '成本要重做');
    redo();
    f.postDrafts();
    assert.equal(f.row('2026-02', item.id).endQty, 8000, '按改过的盘点数量');
    assert.equal(f.costing.requirements(maker, { period: '2026-03' }).done, false, '3 月算过的成本跟着撤回，要重算');
    assert.ok(f.s.db.prepare("SELECT 1 FROM fin_period_jobs WHERE period='2026-03' AND kind='costing#1'").get(), '3 月原来的执行记录留底');
    f.cost('2026-03');
    assert.equal(f.gl('1403', '2026-03'), f.row('2026-03', item.id).endCents, '原材料总账和库存一致');
  } finally {
    f.s.close();
  }
});
