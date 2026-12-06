// call({ aiToken, events })：按接口表发、回答是事件流时逐条交出事件、读到 result 才算完成（AI 导入的识别用它）。
// 凭证、出错、停止信号和普通的 call({ aiToken }) 走同一条路。不开浏览器、不连真实服务：fetch 换成替身。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { call } from '../web/call.js';
import { json, stubBrowser } from '../../../tests/support/browser-fixture.js';

type Table = {
  'POST /ai/things/:id/recognize': { body: { force: boolean }; events: { progress: { stage: string } }; response: { id: string; done: boolean } };
};

const stream = (wire: string) => new Response(wire, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
const LOST = '虚构的中断说明';

/** 记下收到的事件，发一次识别 */
function recognize(stop?: AbortSignal) {
  const seen: [string, unknown][] = [];
  const things = call<Table>({
    aiToken: 'ai-token',
    failure: '虚构失败',
    ...(stop ? { signal: stop } : {}),
    events: { onEvent: (event, data) => seen.push([event, data]), interrupted: LOST },
  });
  return { seen, job: things('POST /ai/things/:id/recognize', { params: { id: 'w1' }, body: { force: true } }) };
}

test('事件流：带 AI 页面凭证和停止信号发，进度逐条交出，result 的内容就是回答', async () => {
  const wire =
    ': 心跳\n\n' +
    'event: progress\ndata: {"stage":"uploading-file"}\n\n' +
    'event: progress\ndata: {"stage":"model"}\n\n' +
    'event: result\ndata: {"id":"w1","done":true}\n\n';
  const browser = stubBrowser(() => stream(wire));
  const stop = new AbortController();
  try {
    const { seen, job } = recognize(stop.signal);
    assert.deepEqual(await job, { id: 'w1', done: true });
    assert.deepEqual(seen, [
      ['progress', { stage: 'uploading-file' }],
      ['progress', { stage: 'model' }],
      ['result', { id: 'w1', done: true }],
    ]);
    const [sent] = browser.calls;
    assert.equal(browser.calls.length, 1, '不另读登录状态：用的是 AI 页面凭证');
    assert.equal(sent.url, '/api/ai/things/w1/recognize');
    assert.equal(sent.init?.method, 'POST');
    assert.equal(new Headers(sent.init?.headers).get('X-ERP-AI-Token'), 'ai-token');
    assert.equal(sent.init?.body, '{"force":true}');
    assert.equal(sent.init?.signal, stop.signal);
  } finally {
    browser.restore();
  }
});

test('事件流：失败的回答（JSON）和普通 call 一样报服务器的说明、带状态码和 code；不交出事件', async () => {
  const browser = stubBrowser(() => json(409, { message: '已有识别结果，请在表格里改。', code: 'conflict' }));
  try {
    const { seen, job } = recognize();
    await assert.rejects(job, { message: '已有识别结果，请在表格里改。', status: 409, code: 'conflict' });
    assert.deepEqual(seen, []);
  } finally {
    browser.restore();
  }
});

test('事件流：没读到 result 就断了按调用方给的话说（算网络错误）；服务器推 error 时报它的说明', async () => {
  const browser = stubBrowser(() => stream('event: progress\ndata: {"stage":"model"}\n\n'));
  try {
    await assert.rejects(recognize().job, { message: LOST, code: 'network' });
  } finally {
    browser.restore();
  }
  const failing = stubBrowser(() => stream('event: error\ndata: {"message":"虚构的识别失败","code":"schema"}\n\n'));
  try {
    await assert.rejects(recognize().job, { message: '虚构的识别失败', code: 'schema' });
  } finally {
    failing.restore();
  }
});

test('事件流：服务端回的是 JSON（不推流）时照普通回答读', async () => {
  const browser = stubBrowser(() => json(200, { id: 'w1', done: true }));
  try {
    const { seen, job } = recognize();
    assert.deepEqual(await job, { id: 'w1', done: true });
    assert.deepEqual(seen, []);
  } finally {
    browser.restore();
  }
});

/** 只给类型检查看的写法：不运行（哪天能编译了，tsc 报“没用上的 @ts-expect-error”） */
const typeOnly = (_check: () => unknown) => undefined;
typeOnly(() => {
  // @ts-expect-error 没给 events 的 call 不收回事件流的键（读不了事件流）
  void call<Table>({ aiToken: 'ai-token', failure: '虚构失败' })('POST /ai/things/:id/recognize', { params: { id: 'w1' }, body: { force: false } });
  // @ts-expect-error 页面凭证的 call() 也不收：事件流用 open() 拿原始响应再读
  void call<Table>()('POST /ai/things/:id/recognize', { params: { id: 'w1' }, body: { force: false } });
});
