// 使用说明页的 Markdown 显示（modules/system/web/Markdown.tsx）：使用手册每一节都显示成标题、段落、列表、表格。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readUserManual } from '../server/user-manual.js';
import { Markdown } from '../web/Markdown.js';

test('使用说明页的 Markdown 显示：使用手册每一节都显示成标题、段落、列表、表格，不留 ** 和表格竖线，站内 .md 链接只显示文字', () => {
  const manual = readUserManual();
  let tables = 0;
  for (const section of manual.sections) {
    const html = renderToStaticMarkup(h(Markdown, { source: section.body }));
    assert.doesNotMatch(html, /\*\*/, section.title + ' 还有没转成加粗的 **');
    assert.doesNotMatch(html, /<p>\|/, section.title + ' 有表格没认出来');
    assert.doesNotMatch(html, /href="[^"#h][^"]*"/, section.title + ' 站内文件链接不该成为链接');
    tables += (html.match(/<table>/g) || []).length;
  }
  assert.ok(tables > 0, '使用手册里的表格显示成表格');
  const sample = renderToStaticMarkup(
    h(Markdown, { source: '### 小标题\n1. **第一步：** 点`保存`\n   - 子项\n2. 见[说明](运维/部署.md)和[订单](#orders)\n\n| 列 | 值 |\n|---|---|\n| 甲 | 乙 |' }),
  );
  assert.equal(
    sample,
    '<h3>小标题</h3><ol><li><strong>第一步：</strong> 点<code>保存</code><ul><li>子项</li></ul></li><li>见说明和<a href="#orders">订单</a></li></ol><div class="markdown-table"><table><thead><tr><th>列</th><th>值</th></tr></thead><tbody><tr><td>甲</td><td>乙</td></tr></tbody></table></div>',
  );
});
