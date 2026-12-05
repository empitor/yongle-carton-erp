// 测试里引 scripts/ 下的 .mjs 脚本要有类型：TypeScript 写的测试（tests/、modules/*/tests/ 下的 .ts、.tsx、.mts）
// import 或 import() 到的 scripts/**/*.mjs，旁边都要有同名的 .d.mts（写测试用到的那部分导出的类型）。
// 没有的话只能用变量路径加载、在测试里手抄一份形状，脚本改了导出类型检查查不出来。.mjs 写的测试本来就不做类型检查，不算。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { refsOf, testFiles } from './module-refs.js';

const typedTests = testFiles.filter((f) => /\.(ts|tsx|mts)$/.test(f));
/** TypeScript 测试里 import、import() 到的 scripts/ 下的 .mjs：引用它的测试 → 脚本 */
let found: { test: string; script: string }[] | undefined;
function scriptImports() {
  return (found ??= typedTests
    .filter((f) => /scripts\/[^'"`\s]+\.mjs/.test(readFileSync(f, 'utf8')))
    .flatMap((f) =>
      refsOf(f)
        .filter((r) => (r.how === 'import' || r.how === 'import()') && !r.typeOnly && /^scripts\/.+\.mjs$/.test(r.target ?? ''))
        .map((r) => ({ test: f, script: r.target ?? '' })),
    ));
}

test('TypeScript 测试引到的 scripts/ 下的 .mjs 旁边都有同名 .d.mts', () => {
  const missing = scriptImports()
    .filter(({ script }) => !existsSync(script.replace(/\.mjs$/, '.d.mts')))
    .map(({ test: t, script }) => `${t} 引了 ${script}，旁边没有 ${script.replace(/\.mjs$/, '.d.mts')}`);
  assert.deepEqual(missing, [], '照 scripts/runtime-control.d.mts 的写法补上测试用到的那部分导出的类型');
});

test('检查认得出测试引的脚本（补丁脚本经 tests/support/patch-scripts-fixture.ts 引）', () => {
  const scripts = new Set(scriptImports().map((i) => i.script));
  assert.ok(scripts.has('scripts/linux/patch-logic.mjs'), [...scripts].join('、'));
});
