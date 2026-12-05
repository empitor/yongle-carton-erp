// 没登录时助手的说法和全站一样（经 requireSignedIn）：401、代码 authentication、说法 signedOutMessage。
// 内存库、虚构数据。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AppError } from '../../core/server/index.js';
import { signedOutMessage } from '../../core/shared/index.js';
import { assistantFixture } from '../../../tests/support/assistant-fixture.js';

const signedOut = (error: unknown) =>
  error instanceof AppError && error.status === 401 && error.code === 'authentication' && error.message === signedOutMessage;

test('没登录：助手的会话接口回全站那句没登录的说法', () => {
  const f = assistantFixture();
  try {
    assert.throws(() => f.manager.state(null), signedOut);
    assert.throws(() => f.manager.create(undefined), signedOut);
  } finally {
    f.close();
  }
});

test('没登录：工具清单里每个工具不能用的原因是全站那句没登录的说法', () => {
  const f = assistantFixture();
  try {
    const tools = f.manager.registry.view(null).tools;
    assert.ok(tools.length > 0);
    for (const tool of tools) {
      assert.equal(tool.permitted, false, tool.name);
      assert.equal(tool.permissionReason, signedOutMessage, tool.name);
    }
  } finally {
    f.close();
  }
});
