// 毛利的收入月份：没有收入凭证的送货（开票确认收入、还没生成凭证的）补录进已算成本的月份时，收入跟着出库成本
// 落到跨期补登的那个月（全部是虚构数据，只用内存库）
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FinanceSettings } from '../server/base/settings.js';
import { FinanceEvents } from '../server/events/events.js';
import { FinanceMargin } from '../server/costing/margin.js';
import { booked, event } from './finance-fixture.js';
import { fixture, maker } from './finance-costing-fixture.js';

test('2 月结账后补录一张 2 月的送货（开票确认收入）：毛利的收入和成本一样记进 3 月，2 月毛利不变', () => {
  const f = fixture();
  try {
    const item = f.raw();
    f.receive(item);
    f.produce(item, '2026-02-08', '10');
    booked(f.s, f.deliver('2026-02-15', '4').id, 'delivery');
    f.cost('2026-02');
    const margin = (period: string) => {
      const listed = new FinanceMargin(f.s).get(maker, { period, group: 'customer' }).rows;
      return listed.reduce((n, r) => n + Number(r.revenue), 0);
    };
    const february = margin('2026-02');
    f.s.db.prepare("UPDATE fin_periods SET status='closed' WHERE period='2026-02'").run();
    const settings = new FinanceSettings(f.s);
    settings.update(maker, { version: settings.get(maker).version, requestId: 'policy', revenueRecognition: 'invoice' });
    const late = f.deliver('2026-02-20', '3');
    new FinanceEvents(f.s).sync(maker);
    assert.equal(event(f.s, late.id, 'delivery').status, 'waiting_invoice');
    assert.equal(margin('2026-02'), february, '还没算 3 月成本：2 月毛利不变');
    assert.equal(margin('2026-03'), 9000, '收入算进下一个要算成本的 3 月');
    // 还没算 3 月成本：估算成本也按跨期补登进 3 月的出库算，和收入同月
    const estimated = new FinanceMargin(f.s).get(maker, { period: '2026-03', group: 'customer' }).rows;
    assert.deepEqual(
      estimated.map((r) => [r.revenue, r.cost, r.estimated]),
      [[9000, 3000, 1]],
      '补登进 3 月那张按 2 月成本估出成本',
    );
    f.cost('2026-03');
    assert.equal(margin('2026-02'), february, '算完 3 月成本：2 月毛利仍不变');
    assert.equal(margin('2026-03'), 9000, '成本按跨期补登进 3 月，收入也在 3 月');
  } finally {
    f.s.close();
  }
});
