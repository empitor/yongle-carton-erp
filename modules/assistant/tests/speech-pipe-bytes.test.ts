// 朗读的音频边收边写给浏览器（modules/assistant/server/speech/pipe-bytes.ts）：用假连接（tests/support/fake-connection.ts）和虚构的上游字节流，不起服务。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pipeBytes } from '../server/speech/pipe-bytes.js';
import { connection } from '../../../tests/support/fake-connection.js';

/** 上游的字节流：chunks 一块块给；fail 在给完以后报错；hang 给完以后一直不结束，直到被取消 */
function upstream(chunks: number[][], end: 'close' | 'fail' | 'hang' = 'close') {
  const state = { cancelled: false };
  const body = new ReadableStream<Uint8Array>({
    pull(c) {
      const next = chunks.shift();
      if (next) return c.enqueue(new Uint8Array(next));
      if (end === 'close') return c.close();
      if (end === 'fail') return c.error(new Error('虚构的上游断开'));
      return new Promise(() => {});
    },
    cancel: () => void (state.cancelled = true),
  });
  return { body, state };
}
const tick = () => new Promise((r) => setImmediate(r));

test('边收边写字节：第一块到了才发响应头，写缓冲满了等它腾出来，写完收尾', async () => {
  let full = true;
  const c = connection(() => full);
  const { body } = upstream([[1, 2], [3]]);
  const piping = pipeBytes(c.res, body, new AbortController().signal, { 'Content-Type': 'audio/pcm' });
  for (let i = 0; i < 5; i++) await tick();
  assert.deepEqual(c.out, [[1, 2]], '缓冲满了，下一块等着');
  assert.equal(c.headers['content-type'], 'audio/pcm');
  full = false;
  c.res.emit('drain');
  await piping;
  assert.deepEqual(c.out, [[1, 2], [3]]);
  assert.equal(c.res.writableEnded, true);
});

test('边收边写字节出错：第一块之前出错原样抛出、还没发响应头；开始写以后出错断开连接；取消就停读上游', async () => {
  const early = connection();
  await assert.rejects(pipeBytes(early.res, upstream([], 'fail').body, new AbortController().signal, {}), /虚构的上游断开/);
  assert.equal(early.res.headersSent, false, '还能回一句中文说明');
  const late = connection();
  await pipeBytes(late.res, upstream([[1]], 'fail').body, new AbortController().signal, {});
  assert.deepEqual([late.out, late.res.destroyed], [[[1]], true]);
  const stopped = connection();
  const page = new AbortController();
  const hanging = upstream([[1]], 'hang');
  const piping = pipeBytes(stopped.res, hanging.body, page.signal, {});
  for (let i = 0; i < 5; i++) await tick();
  page.abort();
  await piping;
  assert.deepEqual([hanging.state.cancelled, stopped.res.destroyed], [true, true]);
});
