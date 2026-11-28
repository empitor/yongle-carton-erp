// 守基线工具本身（tests/checks/module-baseline.ts）：新出现的、修好没改小的都报；更新只改小、不加新的、不改大；
// 已登记的基线文件缺了，--update 不按现在的重建，--init 只给还没有基线的新检查用。
// 被拦了先想：基线是只许变小的棘轮，不要为了让它过去改这里的判定。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareCounts, compareEntries, nextBaseline, type Baseline, type Violation } from './module-baseline.js';

const v = (file: string, what: string, line = 1): Violation => ({ module: '单据流转', file, line, what });
const base: Baseline = {
  entries: [v('server/flow/a.ts', '读 customers（客户产品订单）', 3), v('server/flow/a.ts', '读 customers（客户产品订单）', 9)],
  counts: { 单据流转: 5 },
};

test('和基线比：同一个键多出来的、新的键算新出现的，少了的算修好的；行号挪了不算', () => {
  const moved = [v('server/flow/a.ts', '读 customers（客户产品订单）', 30), v('server/flow/a.ts', '读 customers（客户产品订单）', 40)];
  assert.deepEqual(compareEntries(moved, base.entries), { fresh: [], gone: [] });
  const more = [...moved, v('server/flow/a.ts', '读 customers（客户产品订单）', 50), v('server/flow/b.ts', '读 orders（客户产品订单）')];
  assert.equal(compareEntries(more, base.entries).fresh.length, 2);
  assert.equal(compareEntries(moved.slice(1), base.entries).gone.length, 1);
  assert.deepEqual(compareCounts({ 单据流转: 6, 财务: 1 }, { 单据流转: 5 }).grown, ['单据流转：5 → 6', '财务：0 → 1']);
  assert.deepEqual(compareCounts({ 单据流转: 4 }, { 单据流转: 5 }).shrunk, ['单据流转：5 → 4']);
});

test('--update 只改小：新出现的不收、条数不涨、个数不涨，行号用现在的', () => {
  const now = [v('server/flow/a.ts', '读 customers（客户产品订单）', 7), v('server/flow/b.ts', '读 orders（客户产品订单）')];
  const next = nextBaseline('own-tables', base, 'update', now, { 单据流转: 9, 财务: 2 });
  assert.deepEqual(next.entries, [v('server/flow/a.ts', '读 customers（客户产品订单）', 7)]);
  assert.deepEqual(next.counts, { 单据流转: 5 });
  assert.deepEqual(nextBaseline('own-tables', base, 'update', [], { 单据流转: 3 }).counts, { 单据流转: 3 });
});

test('基线文件缺了 --update 报错、不按现在的重建；--init 只给还没有基线的检查', () => {
  const now = [v('server/flow/b.ts', '读 orders（客户产品订单）')];
  assert.throws(() => nextBaseline('own-tables', undefined, 'update', now), /不按现在的重建/);
  assert.throws(() => nextBaseline('own-tables', base, 'init', now), /只给第一次登记/);
  assert.deepEqual(nextBaseline('own-tables', undefined, 'init', now, { 单据流转: 1 }), { entries: now, counts: { 单据流转: 1 } });
});
