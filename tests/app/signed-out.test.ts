// 没登录全站一句话（modules/core/shared/accounts.ts 的 signedOutMessage），服务端一律经
// modules/core/server/http/permissions.ts 的 requireSignedIn 抛：401、代码 authentication。挑几个不同路子的入口看。虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z } from 'zod';
import { AppError, Store } from '../../modules/core/server/index.js';
import { signedOutMessage } from '../../modules/core/shared/index.js';
import { readManualFor } from '../../modules/system/tests/manual-fixture.js';
import { startHttp } from '../support/http-fixture.js';

const answerSchema = z.object({ message: z.string(), code: z.string().optional() });
const signedOut = { status: 401, message: signedOutMessage, code: 'authentication' };
const answerOf = async (r: Response) => ({ status: r.status, ...answerSchema.parse(await r.json()) });

test('没登录：全站会话关卡、账号列表、进超级管理员模式、改密码、读使用手册都回同一句，401 带 authentication', async () => {
  const store = new Store(':memory:'),
    h = await startHttp(store);
  try {
    // 不带登录 cookie（页面凭证照带，免得先被凭证那一关拦下）
    assert.deepEqual(await answerOf(await h.send('/orders')), signedOut, '全站会话关卡');
    assert.deepEqual(await answerOf(await h.send('/auth/users')), signedOut, '账号列表');
    assert.deepEqual(
      await answerOf(await h.send('/auth/super-admin/enter', { password: 'Fictional-admin-123' })),
      signedOut,
      '进超级管理员模式',
    );
    assert.deepEqual(
      await answerOf(await h.send('/auth/password', { current: 'Fictional-old-123', password: 'Fictional-new-456' })),
      signedOut,
      '改密码',
    );
  } finally {
    await h.close();
    store.close();
  }
  assert.throws(
    () => readManualFor(null),
    (e: unknown) =>
      e instanceof AppError && e.status === 401 && e.code === 'authentication' && e.message === signedOutMessage,
    '读使用手册（页面和助手共用的服务函数）',
  );
});
