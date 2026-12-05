// 项目自己写的代码检查报错（scripts/eslint-local-rules.mjs 的规则、eslint.config.js 里规则选项的 message）都指到一份
// 还在的文档：报错要写明为什么不行、改成什么，看了报错的人顺着文档就能改，不只说“不许”。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import config from '../../eslint.config.js';
import { localRules } from '../../scripts/eslint-local-rules.mjs';

/** 报错里点名的文档路径 */
const docsIn = (message) => [...message.matchAll(/docs\/[^\s“”（）、，。]+?\.md/g)].map((m) => m[0]);

/** 看一条报错：至少点名一份文档，点名的都还在 */
const pointsToDocs = (where, message) => {
  const docs = docsIn(message);
  assert.ok(docs.length > 0, where + ' 的报错没指到文档：' + message);
  for (const doc of docs) assert.ok(existsSync(doc), where + ' 指的文档不在了：' + doc);
};

test('项目自己的规则每条报错都指到还在的文档', () => {
  for (const [name, rule] of Object.entries(localRules))
    for (const [id, message] of Object.entries(rule.meta.messages)) pointsToDocs(`local/${name} 的 ${id}`, message);
});

test('eslint.config.js 里自己写的报错（no-restricted-* 的 message）都指到还在的文档', () => {
  const messages = [];
  const collect = (value) => {
    if (Array.isArray(value)) value.forEach(collect);
    else if (value && typeof value === 'object')
      for (const [key, inner] of Object.entries(value))
        if (key === 'message' && typeof inner === 'string') messages.push(inner);
        else collect(inner);
  };
  collect(config.map((block) => block.rules ?? {}));
  assert.ok(messages.length >= 5, '找不到 eslint.config.js 里自己写的报错');
  for (const message of new Set(messages)) pointsToDocs('eslint.config.js', message);
});
