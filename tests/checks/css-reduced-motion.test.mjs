// 系统“减少动态效果”全站只在 modules/core/web/tokens.css 一处关动画：样式检查（stylelint.config.mjs，npm run lint:css）
// 拦下别处的 prefers-reduced-motion，各模块不再各写一份（脚本里的动画用 modules/core/web/phone.ts 的 prefersReducedMotion）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import stylelint from 'stylelint';
import config from '../../stylelint.config.mjs';

const RULE = 'media-feature-name-disallowed-list';
const code = '@media (prefers-reduced-motion: reduce) { .a { transition: none; } }';

/** 这段样式放在 file 里时被“减少动效只许一处”拦下的说法 */
async function rejected(file, css = code) {
  const { results } = await stylelint.lint({ code: css, codeFilename: file, config });
  return results.flatMap((r) => r.warnings.filter((w) => w.rule === RULE).map((w) => w.text));
}

test('减少动效只许在 tokens.css：别的模块、src 里写的被拦，提示里写明在哪一处', async () => {
  for (const file of ['modules/finance/web/finance.css', 'src/topbar.css']) {
    const texts = await rejected(file);
    assert.equal(texts.length, 1, file);
    assert.match(texts[0] ?? '', /modules\/core\/web\/tokens\.css/);
  }
  // 大小写、和别的条件写在一起也拦
  assert.equal((await rejected('src/a.css', '@media screen and (PREFERS-REDUCED-MOTION: reduce) { .a { color: inherit; } }')).length, 1);
});

test('tokens.css 那一处放行', async () => {
  assert.deepEqual(await rejected('modules/core/web/tokens.css'), []);
});
