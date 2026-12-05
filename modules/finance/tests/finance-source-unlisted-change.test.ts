// 单据内容变了、但“改了什么”列不出的真实路径：本机管理员改了按张计价到货用的纸板尺寸，到货单跟着对齐
// （全部是虚构数据，只用内存库）
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OperationsService } from '../../operations/server/index.js';
import { FinanceEvents } from '../server/events/events.js';
import { FinanceEventViews } from '../server/events/event-views.js';
import { event } from './finance-fixture.js';
import { fixture, maker } from './finance-costing-fixture.js';
import { localAdmin } from '../../../tests/support/flow-fixture.js';

test('按张计价的到货，本机管理员改了纸板长度：事件“有差异”，金额没变、“改了什么”是空的，说明写“没有影响金额的项”', () => {
  const f = fixture();
  try {
    const item = f.raw();
    const { received } = f.receive(item, '2026-02-05');
    const ops = new OperationsService(f.s);
    const current = ops.items(true, item.id)[0];
    ops.saveItem({ ...current, length: Number(current.length) + 100, version: current.version }, localAdmin(), item.id);
    new FinanceEvents(f.s).sync(maker);
    const changed = event(f.s, received.id, 'arrival');
    assert.equal(changed.status, 'difference');
    assert.deepEqual(new FinanceEventViews(f.s).get(maker, changed.id).changes, [], '按张计价，尺寸不在“改了什么”的比较范围里');
    assert.equal(
      changed.problem,
      '单据内容有变（没有影响金额的项），核对原来那张凭证后点“红字冲销并重做”。',
    );
  } finally {
    f.s.close();
  }
});
