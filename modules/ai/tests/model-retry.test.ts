// 模型输出不合格时的重试策略（modules/ai/server/model-retry.ts）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { orderFormSchema } from '../../import/tests/import-support-fixture.js';
import { isBadModelOutput, retryBadModelOutput } from '../server/model-retry.js';
import { AiConnectionError } from '../server/errors.js';
import { AppError } from '../../core/server/index.js';

test('模型输出不合格时自动重试一次；网络类错误和取消不重试', async () => {
  let calls = 0;
  const result = await retryBadModelOutput(async () => {
    calls++;
    if (calls === 1) orderFormSchema.parse({}); // 真实遇到过模型交回空表
    return 'ok';
  });
  assert.equal(result, 'ok');
  assert.equal(calls, 2);

  calls = 0;
  await assert.rejects(
    retryBadModelOutput(async () => {
      calls++;
      orderFormSchema.parse({});
    }),
  );
  assert.equal(calls, 2, '最多两次');

  calls = 0;
  await assert.rejects(
    retryBadModelOutput(async () => {
      calls++;
      throw new AiConnectionError('network', '虚构网络错误', 502);
    }),
  );
  assert.equal(calls, 1, '网络错误不在这里重试');

  calls = 0;
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    retryBadModelOutput(async () => {
      calls++;
      orderFormSchema.parse({});
    }, controller.signal),
  );
  assert.equal(calls, 1, '用户取消了不重试');

  assert.equal(isBadModelOutput(new AppError('虚构', 422, 'model-schema')), true);
  assert.equal(isBadModelOutput(new AppError('虚构', 422, 'validation')), false);
});
