// 插座 aiForAssistant：AI 接入交给助手的连 DeepSeek 出错时抛的错。
// 重写 AI 接入时靠这些测试判断插座有没有接对。不连网、不读写文件。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aiForAssistant } from '../../server/index.js';

test('ConnectionError：认得出、带上 code 和状态码（默认 400），是 Error', () => {
  const { ConnectionError } = aiForAssistant;
  const e = new ConnectionError('timeout', '虚构的超时说明', 504);
  assert.ok(e instanceof ConnectionError);
  assert.ok(e instanceof Error);
  assert.deepEqual([e.code, e.message, e.status], ['timeout', '虚构的超时说明', 504]);
  assert.equal(new ConnectionError('network', '虚构的连不上').status, 400);
  assert.equal(new Error('别的错') instanceof ConnectionError, false);
});
