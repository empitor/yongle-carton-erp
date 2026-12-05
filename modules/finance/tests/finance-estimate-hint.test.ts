// 财务概览“记账口径”顶上的估算提示和“需要处理”一节：只写有数的那几项，为 0 的不写；缺价格、缺数量分开说（纯函数，虚构数据）
import assert from 'node:assert/strict';
import { test } from 'node:test';
import '../shared/page-routes.js';
import { estimateHint } from '../web/overview/estimate-hint.js';
import { overviewTodos } from '../web/overview/todos.js';

const none = { missingTax: 0, missingPrice: 0, missingQuantity: 0 };

test('只有缺价格的单据时不写“0 张单据待补税率”，只写缺价格的', () => {
  assert.equal(
    estimateHint({ ...none, missingPrice: 2 }),
    '本月有 2 张单据缺价格、没算进理论金额，下面的数字是估算。',
  );
});

test('只有缺数量的单据时只写缺数量的，不说成缺价格', () => {
  assert.equal(
    estimateHint({ ...none, missingQuantity: 5 }),
    '本月有 5 张单据缺数量、没算进理论金额，下面的数字是估算。',
  );
});

test('只缺税率时只写待补税率的', () => {
  assert.equal(estimateHint({ ...none, missingTax: 3 }), '本月有 3 张单据待补税率，下面的数字是估算。');
});

test('三样都有时三样分开写', () => {
  assert.equal(
    estimateHint({ missingTax: 1, missingPrice: 4, missingQuantity: 2 }),
    '本月有 1 张单据待补税率，4 张单据缺价格、没算进理论金额，2 张单据缺数量、没算进理论金额，下面的数字是估算。',
  );
});

test('都没有时不提示', () => {
  assert.equal(estimateHint(none), null);
});

type Report = NonNullable<Parameters<typeof overviewTodos>[0]['report']>;
const todosOf = (report: Report) =>
  overviewTodos({
    report,
    summary: null,
    soon: null,
    discounts: null,
    perms: { edit: true, approve: true },
    enabled: true,
  });

test('“需要处理”缺价格、缺数量分成两行，各写各的张数', () => {
  const todos = todosOf({ missingTax: 0, missingPrice: 3, missingQuantity: 2 });
  assert.deepEqual(
    todos.map((t) => [t.label, t.value]),
    [
      ['缺价格、没算进理论金额的单据', '3 张'],
      ['缺数量、没算进理论金额的单据', '2 张'],
    ],
  );
});

test('“需要处理”只有缺数量时只列缺数量那行', () => {
  const todos = todosOf({ missingTax: 0, missingPrice: 0, missingQuantity: 1 });
  assert.deepEqual(
    todos.map((t) => t.key),
    ['quantity'],
  );
});
