// 接口表里不是 JSON 来回的三种：回文件（on.file / href、open）、收原始字节（on.upload / upload）、事件流（on.stream / open）。
// 运行时的行为用真实的 express 和替身 fetch 测；种类用错必须编译不过的写法写在文件末尾、用 @ts-expect-error 标着，由 tsc 守。
// JSON 来回的那种在 tests/core/api-table.test.ts，AI 页面的事件流（call({ aiToken, events })）在 modules/core/tests/call-event-stream.test.ts。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { z } from 'zod';
import { AppError, openEventStream, route } from '../../modules/core/server/index.js';
import type { ApiFile } from '../../modules/core/shared/index.js';
import { call } from '../../modules/core/web/index.js';
import { apiErrorHandler } from '../../server/http-errors.js';
import { json, signedIn, stubBrowser } from '../support/browser-fixture.js';
import { listen } from '../support/http-fixture.js';

type Saved = { id: string; size: number; name: string; note: string };
type RawApi = {
  'GET /files': { response: string[] };
  'GET /files/:id': { query?: { download?: '1' }; response: ApiFile };
  'POST /files/preview': { body: { name: string }; response: ApiFile };
  'POST /files/:id/upload': { query: { name: string }; headers: { 'X-Note': string }; body: ApiFile; response: Saved };
  'POST /files/:id/watch': { body: { from: number }; events: { progress: { step: number } }; response: { done: boolean } };
};
/** 上传最多收几个字节 */
const LIMIT = 8;

/** 起一个按 RawApi 注册的服务（挂在 /api/files，出错交给全站的出错处理），跑完关掉 */
async function withFiles(run: (api: string) => Promise<void>) {
  const router = express.Router();
  const on = route<RawApi>(router, '/files');
  on('GET /files', () => ['a']);
  on.file('GET /files/:id', ({ param, req, res }) => {
    res.set('Content-Disposition', req.query.download === '1' ? 'attachment' : 'inline');
    res.type('text/plain').send('原件 ' + param('id'));
  });
  on.file('POST /files/preview', ({ body, res }) => {
    res.type('text/plain').send('预览 ' + z.object({ name: z.string() }).parse(body).name);
  });
  on.upload(
    'POST /files/:id/upload',
    ({ param, query, bytes, req, connection }) => {
      if (!Buffer.isBuffer(bytes)) throw new AppError('请提交原始字节。', 415);
      assert.equal(connection.closed(), false);
      return { id: param('id'), size: bytes.length, name: z.object({ name: z.string() }).parse(query).name, note: String(req.headers['x-note']) };
    },
    {
      limit: LIMIT,
      status: 201,
      beforeBody: (req) => {
        if (req.headers['x-refuse']) throw new AppError('不许传', 403);
      },
    },
  );
  on.stream('POST /files/:id/watch', ({ body, req, res }) => {
    const stream = openEventStream(req, res, { timeoutMs: 1000 });
    stream.send('progress', { step: z.object({ from: z.number() }).parse(body).from + 1 });
    stream.end('result', { done: true });
  });
  const app = express().use(express.json()).use('/api/files', router).use(apiErrorHandler);
  const served = await listen(app);
  try {
    await run(served.api);
  } finally {
    await served.close();
  }
}
const octets = (body: string, headers: Record<string, string> = {}): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/octet-stream', ...headers },
  body,
});
const answer = async (r: Response) => {
  const body: unknown = await r.json();
  return [r.status, body];
};

test('on.file：处理函数自己写文件头和内容，读的、写的（带 JSON 正文）都行', () =>
  withFiles(async (api) => {
    const read = await fetch(api + '/files/7?download=1');
    assert.deepEqual([read.status, read.headers.get('content-disposition'), await read.text()], [200, 'attachment', '原件 7']);
    const preview = await fetch(api + '/files/preview', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"name":"虚构"}' });
    assert.deepEqual([preview.status, await preview.text()], [200, '预览 虚构']);
  }));

test('on.upload：收原始字节，返回值按表回 JSON、给了 status 的回它；超过上限回 413；beforeBody 先办、不读正文', () =>
  withFiles(async (api) => {
    const saved = await fetch(api + '/files/9/upload?name=' + encodeURIComponent('虚构.pdf'), octets('12345', { 'X-Note': 'n' }));
    assert.deepEqual(await answer(saved), [201, { id: '9', size: 5, name: '虚构.pdf', note: 'n' }]);
    const big = await fetch(api + '/files/9/upload?name=a', octets('x'.repeat(LIMIT + 1)));
    assert.equal(big.status, 413);
    const refused = await fetch(api + '/files/9/upload?name=a', octets('x'.repeat(LIMIT + 1), { 'X-Refuse': '1' }));
    assert.deepEqual(await answer(refused), [403, { message: '不许传', code: 'validation' }]);
  }));

test('on.upload：不给 anyType 只收 application/octet-stream，别的类型的正文交给处理函数时不是字节', () =>
  withFiles(async (api) => {
    const r = await fetch(api + '/files/9/upload?name=a', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: 'x' });
    assert.deepEqual(await answer(r), [415, { message: '请提交原始字节。', code: 'validation' }]);
  }));

test('on.stream：处理函数用 openEventStream 推事件，最后 result', () =>
  withFiles(async (api) => {
    const r = await fetch(api + '/files/3/watch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"from":1}' });
    assert.equal(r.headers.get('content-type')?.split(';')[0], 'text/event-stream');
    const text = await r.text();
    assert.match(text, /event: progress\ndata: \{"step":2\}/);
    assert.match(text, /event: result\ndata: \{"done":true\}/);
  }));

test('call()：href 按键拼链接（路径参数编码，没给的查询参数不带）；open 读的直接取，写的带 JSON 正文和给的页面凭证，失败不抛', async () => {
  const browser = stubBrowser((url) => (url.includes('watch') ? json(500, { message: '虚构失败' }) : new Response('x')));
  const files = call<RawApi>();
  try {
    assert.equal(files.href('GET /files/:id', { params: { id: 'a/b' } }), '/api/files/a%2Fb');
    assert.equal(files.href('GET /files/:id', { params: { id: 7 }, query: { download: '1' } }), '/api/files/7?download=1');
    const stop = new AbortController();
    await files.open('GET /files/:id', { params: { id: 7 } }, { signal: stop.signal, cache: 'no-store' });
    const failed = await files.open('POST /files/:id/watch', { params: { id: 3 }, body: { from: 1 } }, { token: 'csrf-x' });
    assert.equal(failed.status, 500);
    const [read, write] = browser.calls;
    assert.deepEqual([read.url, read.init?.method, read.init?.cache, read.init?.signal, read.init?.body], ['/api/files/7', undefined, 'no-store', stop.signal, undefined]);
    assert.deepEqual(
      [write.url, write.init?.method, Object.fromEntries(new Headers(write.init?.headers)), write.init?.body],
      ['/api/files/3/watch', 'POST', { 'content-type': 'application/json', 'x-erp-auth-token': 'csrf-x' }, '{"from":1}'],
    );
  } finally {
    browser.restore();
  }
});

test('call()：upload 按键拼地址，带页面凭证（不给就现读登录状态）、表里的请求头和文件自己的类型，回答按表有类型', async () => {
  const saved: Saved = { id: '9', size: 2, name: '虚构.pdf', note: 'n' };
  const browser = stubBrowser((url) => (url === '/api/auth/state' ? signedIn() : json(201, saved)));
  const files = call<RawApi>();
  const file = new Blob(['ab'], { type: 'application/pdf' });
  try {
    const input = { params: { id: 9 }, query: { name: '虚构.pdf' }, headers: { 'X-Note': 'n' }, file };
    const got: Saved = await files.upload('POST /files/:id/upload', input, { contentType: file.type });
    assert.deepEqual(got, saved);
    await call<RawApi>({ aiToken: 'ai-x', failure: '虚构失败' }).upload('POST /files/:id/upload', input);
    const sent = browser.calls.filter((c) => c.url !== '/api/auth/state');
    assert.deepEqual(
      sent.map((c) => [c.url, c.init?.method, Object.fromEntries(new Headers(c.init?.headers)), c.init?.body === file]),
      [
        ['/api/files/9/upload?name=%E8%99%9A%E6%9E%84.pdf', 'POST', { 'content-type': 'application/pdf', 'x-erp-auth-token': 'csrf-test', 'x-note': 'n' }, true],
        ['/api/files/9/upload?name=%E8%99%9A%E6%9E%84.pdf', 'POST', { 'content-type': 'application/octet-stream', 'x-erp-ai-token': 'ai-x', 'x-note': 'n' }, true],
      ],
    );
  } finally {
    browser.restore();
  }
});

/** 只给类型检查看的写法：不运行 */
const typeOnly = (_check: () => unknown) => undefined;

typeOnly(() => {
  const on = route<RawApi>(express.Router(), '/files');
  // @ts-expect-error 回文件的键不能按 JSON 注册
  on('GET /files/:id', () => ['a']);
  // @ts-expect-error JSON 的键不能按回文件注册
  on.file('GET /files', () => undefined);
  // @ts-expect-error 回文件的键不能按上传注册
  on.upload('GET /files/:id', () => ({ id: '', size: 0, name: '', note: '' }), { limit: 1 });
  // @ts-expect-error 上传的返回值按表查
  on.upload('POST /files/:id/upload', () => ({ id: 1 }), { limit: 1 });
  // @ts-expect-error 上传要给上限
  on.upload('POST /files/:id/upload', () => ({ id: '', size: 0, name: '', note: '' }));
  // @ts-expect-error 不是事件流的键不能按事件流注册
  on.stream('POST /files/preview', () => undefined);
  // @ts-expect-error 事件流的键不能按 JSON 注册
  on('POST /files/:id/watch', () => ({ done: true }));
});

typeOnly(async () => {
  const files = call<RawApi>();
  const file = new Blob([]);
  // @ts-expect-error 回文件的键不能按 JSON 发（读不出 JSON）
  await files('GET /files/:id', { params: { id: 1 } });
  // @ts-expect-error 事件流的键不能按 JSON 发
  await files('POST /files/:id/watch', { params: { id: 1 }, body: { from: 1 } });
  // @ts-expect-error href 只拼回文件的读地址：JSON 的不行
  files.href('GET /files');
  // @ts-expect-error href 只拼回文件的读地址：写的要带正文，用 open
  files.href('POST /files/preview', { body: { name: 'x' } });
  // @ts-expect-error open 只收回文件、事件流的键
  await files.open('GET /files', {});
  // @ts-expect-error open 写的正文按表查
  await files.open('POST /files/preview', { body: { title: 'x' } });
  // @ts-expect-error upload 只收上传的键
  await files.upload('POST /files/preview', { file });
  // @ts-expect-error upload 要给表里的请求头
  await files.upload('POST /files/:id/upload', { params: { id: 1 }, query: { name: 'a' }, file });
  // @ts-expect-error upload 要给文件
  await files.upload('POST /files/:id/upload', { params: { id: 1 }, query: { name: 'a' }, headers: { 'X-Note': 'n' } });
  const saved = await files.upload('POST /files/:id/upload', { params: { id: 1 }, query: { name: 'a' }, headers: { 'X-Note': 'n' }, file });
  // @ts-expect-error 上传的回答按表有类型
  void saved.url;
});
