// 修改历史写死的字段名只收审计记录里有的（modules/overview/shared/history-fields.ts 的 field、HistoryRow）：
// 记录改了字段名、修改历史漏改时编译不过。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { field, type HistoryRow } from '../shared/history-fields.js';

test('field 原样返回字段名', () => {
  assert.equal(field('unitPriceExact'), 'unitPriceExact');
});

// 名字写错必须编译不过：由类型检查守，哪天能编译了 tsc 报“没用上的 @ts-expect-error”。
const typeOnly = (_check: () => unknown) => undefined;
typeOnly(() => {
  // @ts-expect-error 送货明细没有这个字段
  field('unitPriceExactX');
});
typeOnly(() => {
  const row: HistoryRow = {};
  // @ts-expect-error 按字段名读记录也只收认得的字段
  return row.unitPriceExactX;
});
