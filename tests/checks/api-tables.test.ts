// 服务端挂的地址都在接口表里：前后端之间只有接口表这一个“排插”，前端照着表（和生成的 docs/生成/接口表.md）就能插上。
// - 拦什么：装一遍应用（tests/checks/server-routes.ts）拿到的每个地址，都要经 route<表>()（on、on.file、on.stream、on.upload）注册、
//   在 /api 下，方法和地址对得上 route() 用的某张表里的一个键（表按类型展开，见 tests/checks/api-tables.ts）；
//   直接 router.get/post、router.all、app.get 写的地址，带通配符 * 的、正则写的地址，挂载位置和 route() 的第二个参数对不上的地址都报
//   （只放过前端页面的兜底路由 /{*path}）。反过来，route() 用的表里每个键服务端都挂了。
//   use 挂的不是路由器的处理函数（中间件）逐处对下面的 middlewares：直接回答的（router.use('/x', (req, res) => res.json(…))）、
//   包了一层的子路由器（app.use('/api/x', (q, s, n) => inner(q, s, n))，里面的地址看不见）、新加没登记的都报。
// - 为什么：表外的地址前端只能手写地址和类型，改一边另一边不报错；重写前端或一个模块时，接口表是唯一的合同。
// - 被拦了先想：把地址写进本模块 shared/ 的接口表（回文件、收原始字节、事件流的写法见 modules/core/shared/api-table.ts），
//   服务端用 route() 注册、前端用 call() 发；子路由器直接 use，不包一层。
// - 例外：地址没有例外，也不许登记。middlewares 只登记中间件：只做前置（缓存头、权限和凭证关卡、记栏目叫法）、
//   出错转换和 /api 的 404，不回业务数据；新加一处写明做什么，删了改了同一轮改登记（登记了没挂的也报）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { route } from '../../modules/core/server/index.js';
import { offTableRoutes, serverTableEntries, unlistedHandlers, unservedKeys, type Middleware } from './api-tables.js';
import { routesOf, serverHandlerList, serverRouteList } from './server-routes.js';

const mw = (at: string, file: string, count: number, does: string, upTo?: number): Middleware => ({ at, file, count, does, upTo });
const guards = 'server/http-guards.ts',
  app = 'server/app.ts',
  prompts = ['sales-order', 'supplier-delivery', 'assistant'].map((id) => '/api/ai/prompt-modules/' + id);
/** use 挂的、不是路由器的处理函数，只许是这些（按挂的位置和挂它的文件，个数也要对得上） */
const middlewares: Middleware[] = [
  mw('/', guards, 5, '请求关卡：记失败请求、安全响应头、只许本机或登记的代理域名、解析 JSON、纯财务账号只看财务'),
  mw('/api', guards, 2, '要登录、写接口要页面凭证'),
  mw('/api', app, 1, '/api 下没有的地址回 404'),
  mw('/', app, 1, '全站出错回答；有构建好的页面（dist）时另挂发页面的静态文件', 2),
  mw('/api/ai/imports', app, 1, '识别导入的写操作要业务编辑权限'),
  ...prompts.map((at) => mw(at, app, 1, '提示词设置看要超级管理员账号、改要超级管理员模式')),
  ...prompts.map((at) => mw(at, 'modules/ai/server/prompt-router.ts', 1, 'AI 页面凭证')),
  mw('/api/ai/settings', 'modules/ai/server/settings-router.ts', 3, '超级管理员关卡、AI 页面凭证、出错转成设置页的说法'),
  mw('/api/ai/imports', 'modules/import/server/router.ts', 2, 'AI 页面凭证、识别失败记诊断包'),
  mw('/api/auth', 'modules/accounts/server/auth-router.ts', 1, '不缓存'),
  mw('/api/deletions', 'modules/lifecycle/server/deletion-router.ts', 1, '不缓存'),
  mw('/api/management', 'modules/admin/server/data-management-router.ts', 1, '不缓存、只许本机管理员'),
  mw('/api/assistant', 'modules/assistant/server/router.ts', 1, '不缓存、要登录、写要页面凭证'),
  mw('/api/assistant/transcribe', 'modules/assistant/server/router.ts', 1, '没填密钥时先说语音输入用不了'),
  mw('/api/assistant/speak', 'modules/assistant/server/router.ts', 1, '没填密钥时先说朗读用不了'),
  mw('/api/inbox/bots', 'modules/inbox/server/router.ts', 1, '不缓存'),
  mw('/api/order-batches/:id/receive', 'modules/operations/server/router.ts', 1, '记下登记的是到货单（出错按到货单的栏目叫法说）'),
  mw('/api/flow', 'modules/flow/server/router.ts', 1, '不缓存'),
  mw('/api/flow/:id', 'modules/flow/server/router.ts', 1, '记下单据种类（出错按这种单据的栏目叫法说）'),
  mw('/api/finance', 'modules/finance/server/router.ts', 1, '不缓存、财务查看权限、写要页面凭证、先补扫'),
  mw('/api/documents', 'modules/documents/server/router.ts', 1, '不缓存'),
];

test('服务端挂的每个地址都经 route() 按接口表注册，方法和地址对得上表里的一个键', () => {
  const routes = serverRouteList();
  assert.ok(routes.length > 300 && routes.every((r) => r.viaTable || r.file), '装出来的路由太少，或认不出注册它的文件');
  assert.deepEqual(offTableRoutes(routes, serverTableEntries()), []);
});

test('use 挂的不是路由器的处理函数都是登记过的中间件，登记的都还挂着', () => {
  assert.deepEqual(unlistedHandlers(serverHandlerList(), middlewares), []);
});

test('route() 用的接口表里，每个键服务端都挂了', () => {
  assert.deepEqual(unservedKeys(serverRouteList(), serverTableEntries()), []);
});

test('接口表按类型展开：交叉、按种类映射出来的键都在，回文件、上传、事件流认得出种类', () => {
  const byKey = new Map(serverTableEntries().map((e) => [e.key, e]));
  assert.equal(byKey.get('GET /assistant/memory')?.table, 'AssistantApi', '交叉进来的表');
  assert.equal(byKey.get('POST /orders/:id/confirm')?.declaredIn, 'modules/sales/shared/records-api.ts', '映射出来的键');
  assert.deepEqual(
    ['GET /inbox/:id/file', 'POST /inbox/upload', 'POST /assistant/threads/:id/chat', 'GET /auth/state'].map((k) => byKey.get(k)?.kind),
    ['file', 'upload', 'events', 'json'],
  );
});

type ProbeApi = {
  'GET /probe/table': { response: { ok: boolean } };
};
const probeEntry = (path: string) => ({
  method: 'GET',
  path,
  key: 'GET ' + path,
  table: 'ProbeApi',
  declaredIn: 'tests/checks/api-tables.test.ts',
  response: '{ ok: boolean }',
  kind: 'json' as const,
});
const where = (problem: string) => problem.split('（')[0];

test('回归：直接 router.get 写的、挂错位置的、不在 /api 下的地址都报；经 route() 挂对位置的不报', () => {
  const { routes } = routesOf(() => {
    const app = express();
    const right = express.Router(),
      wrong = express.Router(),
      raw = express.Router();
    route<ProbeApi>(right, '/probe')('GET /probe/table', () => ({ ok: true }));
    route<ProbeApi>(wrong, '/probe')('GET /probe/table', () => ({ ok: true }));
    raw.get('/raw', (_req, res) => {
      res.json({});
    });
    app.use('/api/probe', right);
    app.use('/api/elsewhere', wrong);
    app.use('/api/probe', raw);
    app.get('/outside', (_req, res) => {
      res.json({});
    });
    return app;
  });
  const problems = new Map(offTableRoutes(routes, [probeEntry('/probe/table')]).map((p) => [where(p), p]));
  assert.deepEqual([...problems.keys()].sort(), ['GET /api/elsewhere/table', 'GET /api/probe/raw', 'GET /outside']);
  assert.match(problems.get('GET /api/elsewhere/table') ?? '', /挂载位置/);
  assert.match(problems.get('GET /api/probe/raw') ?? '', /没经 route\(\) 注册/);
  assert.match(problems.get('GET /outside') ?? '', /不在 \/api 下/);
  // 表里写了没人注册的键也报
  assert.deepEqual(unservedKeys(routes, [probeEntry('/probe/table'), probeEntry('/probe/gone')]).map(where), ['GET /probe/gone']);
});

test('回归：/api 下带 * 的、正则写的地址，use 直接回答的、包一层的子路由器都报；登记过的中间件和页面兜底路由不报', () => {
  const { routes, handlers } = routesOf(() => {
    const app = express();
    const star = express.Router(),
      pattern = express.Router(),
      inner = express.Router(),
      answers = express.Router();
    star.get('/files/*rest', (_req, res) => {
      res.json({});
    });
    pattern.get(/^\/x$/, (_req, res) => {
      res.json({});
    });
    inner.get('/hidden', (_req, res) => {
      res.json({});
    });
    answers.use((_req, res, next) => {
      res.set('Cache-Control', 'no-store');
      next();
    });
    answers.use('/direct', (_req, res) => {
      res.json({});
    });
    answers.use((_req, res) => {
      res.json({});
    });
    app.use('/api/star', star);
    app.use('/api/pattern', pattern);
    app.use('/api/wrapped', (req, res, next) => {
      inner(req, res, next);
    });
    app.use('/api/answers', answers);
    app.get('/{*path}', (_req, res) => {
      res.send('页面');
    });
    return app;
  });
  assert.deepEqual(offTableRoutes(routes, []).map(where), ['GET /api/star/files/*rest', 'GET /api/pattern/〔/^\\/x$/〕']);
  const problems = unlistedHandlers(handlers, [mw('/api/answers', '', 1, '不缓存'), mw('/api/gone', '', 1, '登记了却没挂')]);
  // 包一层的子路由器、带路径直接回答的没登记；不带路径直接回答的比登记的多一个；登记了没挂的也报
  assert.deepEqual(problems.map(where), ['/api/wrapped', '/api/answers', '/api/answers/direct', '/api/gone']);
  assert.match(problems[1], /挂了 2 个.*登记的是 1 个/);
});
