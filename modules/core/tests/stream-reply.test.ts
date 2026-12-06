// 流式回复的写出（modules/core/server/http/stream.ts）和读取（modules/core/web/event-stream.ts）：用假连接（tests/support/fake-connection.ts）、假计时器，不起服务、不真等。
import { scopedTimers } from '../../../tests/support/scoped-timers.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openEventStream } from '../server/index.js';
import { STREAM_HEARTBEAT_MS, STREAM_LATEST_MS } from '../server/http/stream.js';
import { readEventStream } from '../web/event-stream.js';
import { connection } from '../../../tests/support/fake-connection.js';

/** 写出的事件，按“名字 data”列出；心跳记成 heartbeat */
const events = (out: unknown[]) =>
  out.map((s) => (s === ': heartbeat\n\n' ? 'heartbeat' : String(s).replace(/^event: (\S+)\ndata: (.*)\n\n$/, '$1 $2')));

test('事件流：发响应头和超时，一条写成 event、data 加空行，每 10 秒一行心跳注释，收尾后不再写', (t) => {
  const timers = scopedTimers(t, { apis: ['setInterval', 'setTimeout', 'Date'] });
  const c = connection();
  const stream = openEventStream(c.req, c.res, { timeoutMs: 1234 });
  assert.deepEqual(c.timeouts, [1234, 1234]);
  assert.equal(c.headers['content-type'], 'text/event-stream; charset=utf-8');
  assert.equal(c.headers['cache-control'], 'no-cache, no-transform');
  assert.equal(c.headers['x-accel-buffering'], 'no', '代理不攒着');
  stream.send('tool', { label: '虚构命令' });
  assert.equal(c.out[0], 'event: tool\ndata: {"label":"虚构命令"}\n\n');
  timers.tick(STREAM_HEARTBEAT_MS * 2);
  stream.end('result', { ok: true });
  timers.tick(STREAM_HEARTBEAT_MS * 3);
  assert.deepEqual(events(c.out), ['tool {"label":"虚构命令"}', 'heartbeat', 'heartbeat', 'result {"ok":true}']);
  assert.equal(c.res.writableEnded, true);
});

test('只算最新一条的事件：同一段 250 毫秒内攒着、新的替掉旧的，到点写出；换段、别的事件、收尾前先写出攒着的', (t) => {
  const timers = scopedTimers(t, { apis: ['setInterval', 'setTimeout', 'Date'] });
  const c = connection();
  const stream = openEventStream<Record<string, unknown>>(c.req, c.res, {
    timeoutMs: 1000,
    latest: { progress: (d) => d.stage, draft: () => 'draft' },
  });
  const progress = (stage: string, n?: number) => stream.send('progress', { stage, n });
  progress('receiving', 1);
  progress('receiving', 2);
  progress('receiving', 3);
  assert.equal(c.out.length, 1, '同一段里没到点的先攒着');
  timers.tick(STREAM_LATEST_MS);
  progress('receiving', 4);
  progress('validating');
  stream.send('draft', { text: '虚' });
  stream.send('draft', { text: '虚构' });
  stream.send('said', { text: '先说一句' });
  stream.send('draft', { text: '虚构回复' });
  stream.send('draft', { text: '虚构回复全文' });
  stream.end('result', { ok: true });
  assert.deepEqual(events(c.out), [
    'progress {"stage":"receiving","n":1}',
    'progress {"stage":"receiving","n":3}',
    'progress {"stage":"receiving","n":4}',
    'progress {"stage":"validating"}',
    'draft {"text":"虚"}',
    'draft {"text":"虚构"}',
    'said {"text":"先说一句"}',
    'draft {"text":"虚构回复全文"}',
    'result {"ok":true}',
  ]);
});

test('事件流断开：回完之前断了调一次 onLost、之后不再写；回完以后再断不算', (t) => {
  const timers = scopedTimers(t, { apis: ['setInterval', 'setTimeout', 'Date'] });
  let lost = 0;
  const c = connection();
  const stream = openEventStream(c.req, c.res, { timeoutMs: 1000, onLost: () => lost++ });
  c.res.destroy();
  c.res.emit('close');
  stream.send('progress', { stage: 'receiving' });
  timers.tick(STREAM_HEARTBEAT_MS);
  stream.end('error', { message: '已停止回复。' });
  assert.equal(lost, 1);
  assert.deepEqual(c.out, []);
  const done = connection();
  openEventStream(done.req, done.res, { timeoutMs: 1000, onLost: () => lost++ }).end('result', {});
  done.res.emit('close');
  assert.equal(lost, 1, '正常结束不算断开');
});

/** 一个响应：text 按字节在 cuts 处切开分块到达（可以切在汉字中间） */
function response(text: string, cuts: number[] = []) {
  const bytes = new TextEncoder().encode(text);
  const edges = [0, ...cuts, bytes.length];
  return new Response(
    new ReadableStream<Uint8Array>({
      start(c) {
        for (let i = 1; i < edges.length; i++) c.enqueue(bytes.slice(edges[i - 1], edges[i]));
        c.close();
      },
    }),
  );
}
const LOST = '虚构的中断说法';
/** 抛出的是带这句说明和错误码的错误 */
const failed = (message: string, code: string) => (e: unknown) =>
  e instanceof Error && e.message === message && 'code' in e && e.code === code;

test('读事件流：事件和汉字跨块也拼得起来，心跳注释跳过，data 解析后交出，返回 result', async () => {
  const wire = 'event: draft\ndata: {"text":"纸箱"}\n\n: heartbeat\n\nevent: progress\ndata: {"stage":"receiving"}\n\nevent: result\ndata: {"id":"t1"}\n\n';
  const seen: unknown[] = [];
  const result = await readEventStream(response(wire, [8, 27, 30, 61]), (event, data) => seen.push([event, data]), LOST);
  assert.deepEqual(result, { id: 't1' });
  assert.deepEqual(seen, [
    ['draft', { text: '纸箱' }],
    ['progress', { stage: 'receiving' }],
    ['result', { id: 't1' }],
  ]);
});

test('读事件流出错：error 事件交出后抛服务器的说明和错误码；没收到 result、网断、没有正文按调用方的说法；主动停止原样抛出', async () => {
  const seen: string[] = [];
  await assert.rejects(
    readEventStream(response('event: error\ndata: {"message":"余额不足","code":"quota"}\n\n'), (e) => seen.push(e), LOST),
    failed('余额不足', 'quota'),
  );
  assert.deepEqual(seen, ['error'], '页面先按 error 收拾（比如丢掉半截字）');
  const lost = failed(LOST, 'network');
  await assert.rejects(readEventStream(response('event: progress\ndata: {}\n\n'), () => {}, LOST), lost);
  await assert.rejects(readEventStream(new Response(null), () => {}, LOST), lost);
  const broken = (name: string) =>
    new Response(
      new ReadableStream<Uint8Array>({
        pull() {
          throw Object.assign(new Error('network error'), { name });
        },
      }),
    );
  await assert.rejects(readEventStream(broken('TypeError'), () => {}, LOST), lost);
  await assert.rejects(readEventStream(broken('AbortError'), () => {}, LOST), { name: 'AbortError' });
});
