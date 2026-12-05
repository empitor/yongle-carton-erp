// 业务单据列表的“已红字冲销 / 红字冲销”标记：到票红冲暂估不算冲销，部分到票撤销后只冲余量暂估的也标出来
// （全部是虚构数据，只用内存库）
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Store } from '../../core/server/index.js';
import { FinanceEventViews } from '../server/events/event-views.js';
import { arrived, confirmBlue, maker, newSettings, reverseSource } from './finance-fixture.js';

const states = (s: Store) =>
  new FinanceEventViews(s).list(maker, { pageSize: 200 }).rows.map((r) => [r.status, r.reversal_state]);

test('到货部分到票（到票红冲了原暂估）：到货那条不标“已红字冲销”', () => {
  const s = new Store(':memory:');
  try {
    newSettings(s, '2026-02');
    const id = arrived(s);
    confirmBlue(s, { direction: 'purchase', number: 'P1', date: '2026-02-10' }, [{ obligationId: id, amount: 6000, estimateAmount: 6000 }]);
    assert.deepEqual(states(s), [['generated', null]]);
  } finally {
    s.close();
  }
});

test('部分到票后撤销、红字冲销只冲余量暂估：处理的那条“已更正”标“红字冲销”，到货那条不标', () => {
  const s = new Store(':memory:');
  try {
    newSettings(s, '2026-02');
    const id = arrived(s);
    confirmBlue(s, { direction: 'purchase', number: 'P1', date: '2026-02-10' }, [{ obligationId: id, amount: 6000, estimateAmount: 6000 }]);
    const done = reverseSource(s, 1, '2026-02-20');
    assert.match(done.handled ?? '', /已冲没到票的余量暂估 40\.00 元/);
    assert.deepEqual(states(s).sort(), [
      ['corrected', 'reversal'],
      ['generated', null],
    ]);
  } finally {
    s.close();
  }
});
