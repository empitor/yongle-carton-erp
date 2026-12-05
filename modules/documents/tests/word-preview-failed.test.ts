// 导出窗、模板设置预览 Word 排版没画出来时（modules/documents/web/export-file.tsx 的 wordPreviewFailed）：
// 给人看中文说明、告诉人可以直接导出，排版库的英文原话不露出来，只留在浏览器控制台。只调函数，不画页面。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WORD_PREVIEW_FAILED, wordPreviewFailed } from '../web/export-file.js';

test('Word 排版预览失败：说中文、说清可以直接导出，不露排版库的英文原话；原话留在控制台', (t) => {
  const warned = t.mock.method(console, 'warn', () => {});
  const shown = wordPreviewFailed(new Error("Can't find end of central directory : is this a zip file ?"));
  assert.equal(shown, WORD_PREVIEW_FAILED);
  assert.match(shown, /可以直接导出/);
  assert.doesNotMatch(shown.replace(/Word|WPS/g, ''), /[A-Za-z]/, '除了 Word、WPS 不出现英文');
  assert.equal(warned.mock.callCount(), 1);
  assert.match(String(warned.mock.calls[0].arguments[0]), /Can't find end of central directory/);
});
