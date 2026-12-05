// 已结账月份的正式报表读结账时的快照（modules/finance/server/reports/reports.ts）：日期在已结账月份、还没补扫的单据
// 不拦那个月的报表（它会记到最早没结账的月份）；没结账的月份照旧拦（内存库、虚构数据）
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Store } from '../../core/server/index.js';
import { FinanceEvents } from '../server/events/events.js';
import { FinanceReports } from '../server/reports/reports.js';
import { closeMonth, deliveryDoc, eventsStep, maker, monthEndJobs, newSettings, physical } from './finance-fixture.js';

test('结账后才确认、日期在已结账月份的送货单还没补扫：那个月的报表照读快照，下个月照旧拦', () => {
  const s = new Store(':memory:');
  try {
    newSettings(s, '2026-01', 100000);
    monthEndJobs(s, '2026-01');
    closeMonth(s, '2026-01');
    const reports = new FinanceReports(s);
    const before = reports.get(maker, 'balance', { period: '2026-01' });
    // 结账以后才确认的 1 月送货单，直接调服务不会补扫
    physical(s, 1, 'delivery', '2026-01-20', deliveryDoc('1'));
    const closed = reports.readiness(maker, { period: '2026-01' });
    assert.equal(closed.ready, true, '已结账月份读快照，不等补扫');
    assert.equal(closed.unsynced, 1, '还没同步的照数（只作参考）');
    assert.deepEqual(reports.get(maker, 'balance', { period: '2026-01' }), before, '读的是结账时的快照');
    assert.ok(reports.get(maker, 'profit', { period: '2026-01' }));
    assert.ok(reports.get(maker, 'cashflow', { period: '2026-01' }));
    // 没结账的 2 月：这张会记进来，照旧拦
    assert.equal(reports.readiness(maker, { period: '2026-02' }).ready, false);
    assert.throws(() => reports.get(maker, 'balance', { period: '2026-02' }), /还没同步进财务/);
    assert.equal(eventsStep(s, '2026-02').ok, false, '下个月的结账检查照旧拦');
  } finally {
    s.close();
  }
});

test('已结账月份的结账检查：日期在那个月、结账以后才出来的单据（没同步的、同步了没处理的）不让“业务单据”一步待处理，下个月照旧拦', () => {
  const s = new Store(':memory:');
  try {
    newSettings(s, '2026-01', 100000);
    monthEndJobs(s, '2026-01');
    closeMonth(s, '2026-01');
    physical(s, 1, 'delivery', '2026-01-20', deliveryDoc('1'));
    const unsynced = eventsStep(s, '2026-01');
    assert.equal(unsynced.ok, true, '没同步的会记进 2 月，1 月这一步算完成');
    assert.equal(eventsStep(s, '2026-02').ok, false, '2 月照旧拦');
    // 同步成财务事件、还没生成凭证（状态 ready）：一样记进 2 月
    new FinanceEvents(s).sync(maker);
    const synced = eventsStep(s, '2026-01');
    assert.equal(synced.ok, true);
    assert.equal(synced.key === 'events' && synced.count, 0, '不列待处理的张数');
    const open = eventsStep(s, '2026-02');
    assert.equal(open.ok, false, '2 月照旧拦');
    assert.equal(open.key === 'events' && open.count, 1);
  } finally {
    s.close();
  }
});
