// 归档、永久删除识别文件的确认窗（modules/import/web/OrderDialogs.tsx 的 DeleteFilesDialog）：后果写在顶上的说明里。
// 说明和提醒用 Hint，不是出错，读屏不抢着念（docs/界面/公共件.md）。只渲染。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DeleteFilesDialog } from '../web/OrderDialogs.js';

test('永久删除和归档的后果说明都是 Hint：永久删除是黄色提醒，都不带 role="alert"', () => {
  const render = (permanent: boolean) =>
    renderToStaticMarkup(h(DeleteFilesDialog, { names: ['虚构订单.pdf'], permanent, close: () => {}, confirm: () => {} }));
  const permanent = render(true);
  assert.match(permanent, /<p class="record-hint tone-warning">原件、识别结果和修改历史都会删掉，不能恢复。/);
  assert.doesNotMatch(permanent, /role="alert"/);
  const archive = render(false);
  assert.match(archive, /<p class="record-hint tone-info">会取消正在进行的识别；/);
  assert.doesNotMatch(archive, /role="alert"/);
});
