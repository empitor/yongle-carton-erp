// 联网搜索限速窗口（modules/ai/server/web.ts）：每秒最多 limit 个请求，超额等待最早窗口释放，支持 AbortSignal 取消。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isRecord } from '../../core/shared/index.js';
import { requestWindow, webSearch } from '../server/web.js';
import { fakeDeepSeek, fakeKey } from '../../../tests/support/fake-deepseek.js';

const field = (value: unknown, key: string): unknown => (isRecord(value) ? value[key] : undefined);
const flush = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};

test('限速接在搜索上：同时发 6 个搜索，前 5 个马上发，第 6 个等到最早那个满一秒才发', async () => {
  let now = 0,
    release = () => {};
  const waited: number[] = [];
  const slot = requestWindow(5, () => now, (ms) => {
    waited.push(ms);
    return new Promise<void>((resolve) => (release = () => ((now += ms), resolve())));
  });
  const fake = fakeDeepSeek();
  let sent = 0;
  const transport: typeof fake.transport = (request) => (sent++, fake.transport(request));
  const all = Promise.all(Array.from({ length: 6 }, (_, i) => webSearch(transport, fakeKey, { query: '虚构' + i, count: 10 }, slot)));
  await flush();
  assert.equal(sent, 5);
  assert.deepEqual(waited, [1000]);
  release();
  await all;
  assert.equal(sent, 6);
});

test('限速：一秒内最多发 limit 个，第 limit+1 个等到最早那个满一秒；等的时候点停止就不等了', async () => {
  let now = 0;
  const waited: number[] = [];
  const slot = requestWindow(5, () => now, async (ms) => {
    waited.push(ms);
    now += ms;
  });
  for (let i = 0; i < 5; i++) await slot();
  assert.deepEqual(waited, []);
  now = 200;
  await slot();
  assert.deepEqual(waited, [800]);
  const stop = new AbortController();
  stop.abort();
  await assert.rejects(slot(stop.signal), (e: unknown) => field(e, 'name') === 'AbortError');
});
