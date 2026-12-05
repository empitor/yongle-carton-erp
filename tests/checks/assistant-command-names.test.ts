/**
 * 助手命令说明的第一句写成“短名字：什么时候用”（技能 add-feature“助手工具”第 2 步，docs/功能/助手命令.md“命令目录”）。
 * 短名字就是状态行“正在〈叫法〉…”、“没做成：〈叫法〉”的叫法（command-directory.ts 的 commandLabel），命令目录每行也印这一句。
 * 拦：第一句不是以“短名字：”开头（叫法截在别的标点上，或冒号前面就到了句号）、短名字超过 10 个字或少于 2 个字、
 * 冒号后面到句号是空的。说明从工具注册表装出来的清单里取（和发给模型的同一份），新加的命令自动在内。
 * 短名字不带英文字母、不说“用户”由 modules/assistant/tests/command-directory.test.ts 守。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AssistantToolRegistry } from '../../modules/assistant/server/tool-registry.js';
import { commandLabel, firstSentence } from '../../modules/assistant/server/command-directory.js';
import { Store } from '../../modules/core/server/index.js';

/** 短名字最少、最多几个字（空格不算） */
const LABEL_MIN_CHARS = 2;
const LABEL_MAX_CHARS = 10;

/** 注册表里全部命令的名字和说明（不按账号筛） */
function registeredTools() {
  const store = new Store(':memory:'),
    registry = new AssistantToolRegistry(store);
  try {
    return registry.view().tools.map(({ name, description }) => ({ name, description }));
  } finally {
    registry.close();
    store.close();
  }
}

test('助手命令说明的第一句是“短名字：什么时候用”', () => {
  const tools = registeredTools();
  assert.ok(tools.length > 0, '注册表里没有命令');
  const problems = tools.flatMap(({ name, description }) => {
    const label = commandLabel(description, name),
      first = firstSentence(description),
      chars = [...label.replace(/\s/g, '')].length;
    if (!first.startsWith(label + '：'))
      return [name + '：第一句要以“短名字：”开头，现在是“' + first + '”'];
    if (chars < LABEL_MIN_CHARS || chars > LABEL_MAX_CHARS)
      return [name + '：短名字“' + label + '”有 ' + chars + ' 个字，要 ' + LABEL_MIN_CHARS + ' 到 ' + LABEL_MAX_CHARS + ' 个'];
    if (!first.slice(label.length + 1).trim()) return [name + '：冒号后面要写什么时候用'];
    return [];
  });
  assert.deepEqual(problems, []);
});
