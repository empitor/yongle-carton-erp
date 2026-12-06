// 员工借还款窗口读科目表时、读失败时都有交代（不会点了没反应）；存货期初对不上时的“怎么办”按导航里的叫法说，
// 去重做成本的链接只给能算成本的人。虚构数据，渲染成 HTML 看。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AdvanceForm } from '../web/costs/ExpenseDialogs.js';
import { StockOpeningAdvice } from '../web/stock-opening.js';
import { costsTabNames } from '../web/costs/costs-tabs.js';
import { pageKit } from '../../core/web/index.js';

const { pageTitle } = pageKit;

test('员工借还款窗口：科目表还在读时开窗写“正在读”，读失败写原因，提交按钮不能点', () => {
  const close = () => {};
  const loading = renderToStaticMarkup(h(AdvanceForm, { accounts: null, error: '', close }));
  assert.match(loading, /新建员工借还款/);
  assert.match(loading, /科目表/);
  const failed = renderToStaticMarkup(h(AdvanceForm, { accounts: null, error: '连不上服务器', close }));
  assert.match(failed, /连不上服务器/);
  assert.match(failed, /<button type="submit"[^>]*disabled/);
});

test('存货期初对不上：能算成本的给“去重做成本”链接，页签按导航叫法说；不能算的不给链接，请财务负责人重做', () => {
  const can = renderToStaticMarkup(h(StockOpeningAdvice, { canRedo: true }));
  assert.ok(can.includes(`“${pageTitle('finance-costs')}”的“${costsTabNames.costing}”页签`), can);
  assert.match(can, /<a [^>]*>去重做成本<\/a>/);
  assert.doesNotMatch(can, /成本页/);
  const cannot = renderToStaticMarkup(h(StockOpeningAdvice, { canRedo: false }));
  assert.doesNotMatch(cannot, /<a /);
  assert.match(cannot, /财务负责人/);
});
