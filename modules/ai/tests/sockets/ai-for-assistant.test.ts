// 插座 aiForAssistant：AI 接入交给助手的连 DeepSeek 出错时抛的错、登记助手的提示词模块。
// 重写 AI 接入时靠这些测试判断插座有没有接对。不连网、不读写文件。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { promptModules } from '../../shared/index.js';
import { aiForApp, aiForAssistant } from '../../server/index.js';
// 助手的提示词模块由助手经 aiForAssistant.prompts.register 登记
import '../../../assistant/server/index.js';

test('ConnectionError：认得出、带上 code 和状态码（默认 400），是 Error', () => {
  const { ConnectionError } = aiForAssistant;
  const e = new ConnectionError('timeout', '虚构的超时说明', 504);
  assert.ok(e instanceof ConnectionError);
  assert.ok(e instanceof Error);
  assert.deepEqual([e.code, e.message, e.status], ['timeout', '虚构的超时说明', 504]);
  assert.equal(new ConnectionError('network', '虚构的连不上').status, 400);
  assert.equal(new Error('别的错') instanceof ConnectionError, false);
});

test('prompts.register：助手登记的模块在目录里；同一编号再登记报错（说明是谁登记的），目录不变', () => {
  const ids = aiForApp.prompts.modules().map((m) => m.id);
  assert.ok(ids.includes('assistant'));
  const assistant = promptModules.find((m) => m.id === 'assistant');
  assert.ok(assistant);
  assert.throws(
    () => aiForAssistant.prompts.register('助手', { definition: assistant, defaultPreset: () => assert.fail('不会用到') }),
    /已由助手登记/,
  );
  assert.deepEqual(aiForApp.prompts.modules().map((m) => m.id), ids);
});

test('limits：朗读的计费字符上限、搜索词的字数上限是正整数，朗读的比搜索词的大', () => {
  const { ttsBillingChars, searchQueryChars } = aiForAssistant.limits;
  for (const n of [ttsBillingChars, searchQueryChars]) assert.ok(Number.isInteger(n) && n > 0);
  assert.ok(ttsBillingChars > searchQueryChars);
});
