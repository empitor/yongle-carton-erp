// 变异测试配置（stryker.config.mjs）按路径点名要改坏的文件和守它们的测试；模块搬家后路径没跟上，那一组跑时就悄悄少跑几份。
// 这里只读配置的文字（不 import：它一加载就建临时目录、改环境变量），逐个核对点名的文件都在。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

test('变异测试配置里点名的源码和测试文件都在', () => {
  const text = readFileSync('stryker.config.mjs', 'utf8');
  const named = [...text.matchAll(/'((?:modules|server|shared|src|scripts|tests)\/[^':]+\.[cm]?[jt]sx?)(?::[\d-]+)?'/g)];
  assert.ok(named.length > 10, '没从 stryker.config.mjs 里认出点名的文件，写法变了要跟着改这条检查');
  const missing = [...new Set(named.map((m) => m[1]))].filter((f) => !existsSync(f));
  assert.deepEqual(missing, [], '这些文件不在了，改 stryker.config.mjs 里的路径：' + missing.join('、'));
});
