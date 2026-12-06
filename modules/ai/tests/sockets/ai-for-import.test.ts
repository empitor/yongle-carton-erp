// 插座 aiForImport：AI 接入交给识别导入的（插座在 modules/ai/server/sockets/ai-for-import.ts）：只经 modules/ai/server/index.ts 拿插座值。
// 连 DeepSeek 出错时抛的错、不合格输出的重试、AI 页面的关卡、登记提示词模块。重写 AI 接入时靠这些测试判断插座有没有接对。
// 不连网、不读写文件；关卡挂在本机临时端口上试。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z, ZodError } from 'zod';
import { promptModules } from '../../shared/index.js';
import { aiForApp, aiForImport } from '../../server/index.js';
// 订单、送货单识别的两个提示词模块由识别导入经 aiForImport.prompts.register 登记
import '../../../import/server/index.js';
import { mountRouter } from '../../../../tests/support/http-fixture.js';

test('ConnectionError：认得出、带上 code 和状态码（默认 400），是 Error', () => {
  const { ConnectionError } = aiForImport;
  const e = new ConnectionError('quota', '虚构的余额不足', 422);
  assert.ok(e instanceof ConnectionError && e instanceof Error);
  assert.deepEqual([e.code, e.message, e.status], ['quota', '虚构的余额不足', 422]);
  assert.equal(new ConnectionError('network', '虚构的连不上').status, 400);
  assert.equal(new Error('别的错') instanceof ConnectionError, false);
});

test('retryBadModelOutput：不合格输出再试一次；别的错、已取消的不再试', async () => {
  let calls = 0;
  const ok = await aiForImport.retryBadModelOutput(async () => {
    calls++;
    if (calls === 1) throw new ZodError([]);
    return '第二次';
  });
  assert.deepEqual([ok, calls], ['第二次', 2]);

  calls = 0;
  await assert.rejects(
    aiForImport.retryBadModelOutput(async () => {
      calls++;
      throw new aiForImport.ConnectionError('network', '虚构的连不上', 502);
    }),
    /虚构的连不上/,
  );
  assert.equal(calls, 1);

  calls = 0;
  const aborted = AbortSignal.abort();
  await assert.rejects(
    aiForImport.retryBadModelOutput(async () => {
      calls++;
      throw new ZodError([]);
    }, aborted),
  );
  assert.equal(calls, 1);
});

/** 关卡拒绝时回的话 */
const refusal = z.looseObject({ message: z.string() });

test('pageGuard：不缓存、读放行；跨站拒绝；写入不带或带错页面凭证拒绝，带对放行', async () => {
  const token = 'a'.repeat(64);
  const served = await mountRouter('/api/guarded', aiForImport.pageGuard(token, '虚构页面'));
  const url = served.api + '/guarded/x';
  try {
    const read = await fetch(url);
    // 关卡放行后这里没有地址，回 404
    assert.equal(read.status, 404);
    assert.equal(read.headers.get('cache-control'), 'no-store');
    const cross = await fetch(url, { headers: { 'sec-fetch-site': 'cross-site' } });
    assert.equal(cross.status, 403);
    assert.match(refusal.parse(await cross.json()).message, /虚构页面只允许从本机/);
    const noToken = await fetch(url, { method: 'POST' });
    assert.equal(noToken.status, 403);
    assert.match(refusal.parse(await noToken.json()).message, /页面安全凭证无效/);
    const wrong = await fetch(url, { method: 'POST', headers: { 'x-erp-ai-token': 'b'.repeat(64) } });
    assert.equal(wrong.status, 403);
    const right = await fetch(url, { method: 'POST', headers: { 'x-erp-ai-token': token } });
    assert.equal(right.status, 404);
  } finally {
    await served.close();
  }
});

test('prompts.register：识别导入登记的两个模块在目录里；同一编号再登记报错（说明是谁登记的），目录不变', () => {
  const ids = aiForApp.prompts.modules().map((m) => m.id);
  assert.ok(ids.includes('sales-order') && ids.includes('supplier-delivery'));
  const salesOrder = promptModules.find((m) => m.id === 'sales-order');
  assert.ok(salesOrder);
  assert.throws(
    () => aiForImport.prompts.register('识别导入', { definition: salesOrder, defaultPreset: () => assert.fail('不会用到') }),
    /已由识别导入登记/,
  );
  assert.deepEqual(aiForApp.prompts.modules().map((m) => m.id), ids);
});

test('provider：接口地址是 https 的网址，模型名不空', () => {
  const { endpoint, model } = aiForImport.provider;
  assert.equal(new URL(endpoint).protocol, 'https:');
  assert.ok(model.trim().length > 0);
});
