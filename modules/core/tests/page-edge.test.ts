// 详情面板 ↑↓ 走到页边翻页（modules/core/web/useRecordSelection.ts 的 usePageEdge）：新一页到了才选首行或末行。
// “到了”按行编号和翻页那一刻比，不看数组是不是同一个：采购单页每次渲染都新建 rows（内容还是旧的这一页），
// 不能因此选成旧一页的首行。仓库里没有能跑 effect 的渲染器，判断抽成 pageEdge 单测。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pageEdge } from '../web/useRecordSelection.js';

const page1 = [{ id: 58 }, { id: 57 }, { id: 9 }],
  page2 = [{ id: 8 }, { id: 7 }];

test('往后翻：旧的这一页换了个新数组（每次渲染都新建）不算到了；行编号换了才选新一页的首行', () => {
  const pending = pageEdge.mark(1, page1);
  assert.equal(pageEdge.arrived(pending, [...page1]), undefined, '还是旧的这一页');
  assert.equal(pageEdge.arrived(pending, page1.map((r) => ({ ...r }))), undefined, '行对象也是新的，编号没变');
  assert.equal(pageEdge.arrived(pending, []), undefined, '读取中的空列表');
  assert.deepEqual(pageEdge.arrived(pending, page2), { id: 8 });
});

test('往前翻选新一页的末行；没有翻页时什么都不选', () => {
  assert.deepEqual(pageEdge.arrived(pageEdge.mark(-1, page2), page1), { id: 9 });
  assert.equal(pageEdge.arrived(pageEdge.mark(-1, page2), [...page2]), undefined);
  assert.equal(pageEdge.arrived(null, page2), undefined);
});
