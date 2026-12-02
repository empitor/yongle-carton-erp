// AI 设置接口填写不合格时的说法：和全站一样按界面叫法说哪一栏不对，不露英文字段名。假 DeepSeek，内存库。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { AiSettingsManager } from '../../modules/ai/server/settings-manager.js';
import { createApp } from '../../server/app.js';
import { Store, credentialProtection } from '../../modules/core/server/index.js';
import { listen, testProblems } from '../support/http-fixture.js';
import { fakeDeepSeek, testProtector } from '../support/fake-deepseek.js';

test('AI 设置提交不合格：回 400，按设置页的叫法说哪一栏不对，不带英文字段名', async () => {
  const m = new AiSettingsManager({ transport: fakeDeepSeek().transport, protector: testProtector }),
    store = new Store(':memory:'),
    server = await listen(createApp(store, { aiSettings: m, problems: testProblems() }));
  const post = async (path: string, body: unknown) => {
    const res = await fetch(server.origin + '/api/ai/settings' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-ERP-AI-Token': m.csrfToken },
      body: JSON.stringify(body),
    });
    const reply: unknown = await res.json();
    return { status: res.status, message: z.object({ message: z.string() }).parse(reply).message };
  };
  try {
    const unconfirmed = await post('/key/delete', { expectedRevision: 0 });
    assert.equal(unconfirmed.status, 400);
    assert.match(unconfirmed.message, /删除确认/);
    const tooMany = await post('/preferences', { recognitionConcurrency: 9, expectedRevision: 0 });
    assert.equal(tooMany.status, 400);
    assert.match(tooMany.message, /^同时识别文件数：/);
    assert.doesNotMatch(unconfirmed.message, /[A-Za-z]{4,}/);
  } finally {
    await server.close();
    m.close();
    store.close();
  }
});

test('AI 密钥凭据加密失败：回 503 storage 并带原中文提示，已存原密钥、偏好和修订号不动', async () => {
  const keptKey = 'sk-fictional-kept-key-0001';
  const dir = mkdtempSync(join(tmpdir(), 'erp-ai-cred-err-'));
  const dbPath = join(dir, 'ai-settings.sqlite');
  let failProtect = false;
  const flaky = {
    protect: (s: string) => {
      if (failProtect) throw new credentialProtection.Error('虚构凭据保护不可用，已有配置未清空。');
      return testProtector.protect(s);
    },
    unprotect: testProtector.unprotect,
  };
  const transport = fakeDeepSeek({ key: keptKey }).transport;
  const m = new AiSettingsManager({ file: dbPath, transport, protector: flaky }),
    store = new Store(':memory:'),
    server = await listen(createApp(store, { aiSettings: m, problems: testProblems() }));
  const headers = { 'Content-Type': 'application/json', 'X-ERP-AI-Token': m.csrfToken };
  let reopened: AiSettingsManager | undefined;
  try {
    const saved = await fetch(server.origin + '/api/ai/settings/key/save', {
      method: 'POST',
      headers,
      body: JSON.stringify({ apiKey: keptKey, expectedRevision: 0 }),
    });
    assert.equal(saved.status, 200);
    const prefs = await fetch(server.origin + '/api/ai/settings/preferences', {
      method: 'POST',
      headers,
      body: JSON.stringify({ recognitionConcurrency: 5, expectedRevision: 1 }),
    });
    assert.equal(prefs.status, 200);
    failProtect = true;
    const res = await fetch(server.origin + '/api/ai/settings/key/save', {
      method: 'POST',
      headers,
      body: JSON.stringify({ apiKey: 'sk-fictional-new-key-0002', expectedRevision: 2 }),
    });
    const body = z.object({ message: z.string(), code: z.string() }).parse(await res.json());
    assert.equal(res.status, 503);
    assert.equal(body.code, 'storage');
    assert.equal(body.message, '虚构凭据保护不可用，已有配置未清空。');
    assert.equal(m.view().hasKey, true);
    assert.equal(m.view().recognitionConcurrency, 5);
    assert.equal(m.view().revision, 2);
    // 假 DeepSeek 只接受 keptKey：查余额通过即可证明保存的仍是原密钥而非被改写
    const balance = await fetch(server.origin + '/api/ai/settings/balance', { method: 'POST', headers });
    assert.equal(balance.status, 200);
    assert.equal(z.object({ available: z.boolean() }).parse(await balance.json()).available, true);
    // 重开同一测试库验证磁盘上的配置库也原样保留原密钥、偏好与修订号
    reopened = new AiSettingsManager({ file: dbPath, transport, protector: testProtector });
    assert.equal(reopened.view().hasKey, true);
    assert.equal(reopened.view().recognitionConcurrency, 5);
    assert.equal(reopened.view().revision, 2);
    assert.equal((await reopened.balance()).available, true);
  } finally {
    reopened?.close();
    await server.close();
    m.close();
    store.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});
