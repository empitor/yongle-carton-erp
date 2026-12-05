// 数据管理勾选后的选择条（modules/admin/web/BulkBar.tsx）用全站的 SelectionBar：“已选 N 条”、主按钮“批量修改”，
// “更多”里批量归档、批量恢复，分隔线下批量删除，再是“清除选择”；AI 识别文件没有批量修改。只渲染，虚构数据。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import BulkBar from '../web/BulkBar.js';
import type { ListedRecord } from '../web/record-types.js';

const noop = () => {};
// 选择条只看勾了几条，两条虚构的识别文件就够
const rows: ListedRecord[] = ['a', 'b'].map((id) => ({
  record: { id, version: 1, archived: false, name: '虚构' + id + '.pdf' },
}));
const render = (module: string, batch = false) =>
  renderToStaticMarkup(
    h(BulkBar, {
      module,
      chosen: rows,
      busy: false,
      act: noop,
      remove: noop,
      clear: noop,
      batch,
      setBatch: noop,
      draft: { key: 'notes', value: '' },
      setDraft: noop,
      confirmBatch: noop,
    }),
  );
/** 按出现先后列出按钮、菜单项和分隔线 */
const order = (html: string) =>
  [...html.matchAll(/<(button|hr)\b[^>]*>([^<]*)/g)].map((m) => (m[1] === 'hr' ? '—' : m[2]));

test('数据管理选择条：已选 N 条、批量修改，“更多”里归档恢复在上、删除在分隔线下标红', () => {
  const html = render('orders');
  assert.match(html, /class="selection-bar"/);
  assert.match(html, /已选 2 条/);
  assert.deepEqual(order(html), ['批量修改', '批量归档', '批量恢复', '—', '批量删除', '清除选择']);
  assert.match(html, /class="danger-text"[^>]*>批量删除/);
});

test('AI 识别文件没有批量修改，就没有主按钮', () => {
  assert.deepEqual(order(render('workspaces')), ['批量归档', '批量恢复', '—', '批量删除', '清除选择']);
});

test('批量修改是开关：读屏念得出开没开', () => {
  assert.match(render('orders'), /aria-pressed="false"[^>]*>批量修改/);
  assert.match(render('orders', true), /aria-pressed="true"[^>]*>批量修改/);
});

test('填值那一行开着时只有“核对并批量保存”是实心主按钮，批量修改退成次要', () => {
  assert.match(render('orders'), /class="primary"[^>]*>批量修改/);
  const open = render('orders', true);
  assert.match(open, /class="secondary"[^>]*>批量修改/);
  assert.doesNotMatch(open, /class="primary"[^>]*>批量修改/);
});

test('点了批量修改：填值那一行在选择条上面', () => {
  const html = render('orders', true);
  assert.ok(html.indexOf('adm-data-batch') < html.indexOf('selection-bar'));
  assert.match(html, /核对并批量保存/);
});
