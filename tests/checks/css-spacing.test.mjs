// 间距只引用变量：calc()、max() 这类函数里带单位的数也算写死（stylelint.config.mjs 的 erp/spacing-function-length）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import stylelint from 'stylelint';
import config from '../../stylelint.config.mjs';

const RULE = 'erp/spacing-function-length';

/** 每条声明各写一行、一起查一遍（stylelint 每查一次都要先读配置，逐条查太慢），返回每条被这条规则拦下的提示 */
async function rejected(declarations) {
  const code = declarations.map((d) => `.a { ${d}; }`).join('\n');
  const { results } = await stylelint.lint({ code, config });
  const warnings = results.flatMap((r) => r.warnings.filter((w) => w.rule === RULE));
  return declarations.map((_, i) => warnings.filter((w) => w.line === i + 1).map((w) => w.text));
}

test('间距属性的函数里写死的长度被拦，提示里写明是哪个数', async () => {
  const cases = [
    ['margin-right: calc(var(--assistant-w) + max(var(--panel-w), 420px))', '420px'],
    ['padding: 0 calc(var(--space-md) + 8px)', '8px'],
    ['gap: min(2rem, var(--space-lg))', '2rem'],
    ['row-gap: clamp(var(--space-sm), 1.5vw, var(--space-lg))', '1.5vw'],
    ['margin-top: calc(-4px)', '-4px'],
    ['padding-bottom: calc(env(safe-area-inset-bottom, 6px) + var(--space-sm))', '6px'],
    ['margin-inline: CALC(var(--space-sm) - 2PX)', '2PX'],
  ];
  const texts = await rejected(cases.map(([d]) => d));
  cases.forEach(([declaration, word], i) => {
    assert.equal(texts[i].length, 1, declaration);
    assert.ok(texts[i][0].includes('“' + word + '”'), declaration);
  });
});

test('无单位的乘数、0、百分比、变量名里的数字放行；不是间距的属性不归这条管', async () => {
  const declarations = [
    'margin: 0 calc(-1 * var(--space-xl)) calc(-1 * var(--space-lg))',
    'padding: calc(var(--tabbar-h) + env(safe-area-inset-bottom) + var(--space-2xl))',
    'margin-left: calc(100% - var(--gutter-detail))',
    'gap: max(var(--space-3xs), 0px)',
    'margin-right: calc(var(--assistant-w, 0px) + var(--space-sm))',
    'width: min(420px, 80vw)',
    'left: calc(100% + 6px)',
  ];
  const texts = await rejected(declarations);
  declarations.forEach((declaration, i) => assert.deepEqual(texts[i], [], declaration));
});
