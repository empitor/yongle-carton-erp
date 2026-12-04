// 正式入口加载后操作叫法登记齐全：叫法由各模块加载时登记（registries.operationLabels），缺了不报错，
// 只退成“其他操作”、出错记录里的地址只剩 /api。server/app.ts 对账号服务端只有类型引用，账号的叫法要靠
// server/index.ts 引 AuthManager 才登记上，这类“靠入口顺带加载”的缺口由这里守。
// 照 server/index.ts 的引用（不加载它本身：正式启动入口，测试不许加载；下面逐个写出，和它的源码核对一致）
// 在一份隔离的模块图里按同样的先后加载，不受测试运行器预加载（tests/support/database-fixture.ts）和同进程别的测试文件影响；
// 再让这份图里的出错记录（recordFailedRequests 记进 ProblemLog）对服务端挂的全部路由各记一条 500，看记下的叫法和地址。
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { refsOf } from '../checks/module-refs.js';
import { serverRouteList } from '../checks/server-routes.js';
import { registries } from '../../modules/core/server/index.js';

/** server/index.ts 加载的文件，按它源码里的先后（同一个文件只写第一次） */
const entryLoaders: Record<string, () => Promise<unknown>> = {
  'server/database.ts': () => import('../../server/database.js'),
  'modules/core/server/index.ts': () => import('../../modules/core/server/index.js'),
  'server/app.ts': () => import('../../server/app.js'),
  'modules/system/server/index.ts': () => import('../../modules/system/server/index.js'),
  'modules/ai/server/index.ts': () => import('../../modules/ai/server/index.js'),
  'modules/import/server/index.ts': () => import('../../modules/import/server/index.js'),
  'modules/accounts/server/index.ts': () => import('../../modules/accounts/server/index.js'),
  'modules/ai/shared/index.ts': () => import('../../modules/ai/shared/index.js'),
  'modules/core/shared/index.ts': () => import('../../modules/core/shared/index.js'),
  'modules/assistant/server/index.ts': () => import('../../modules/assistant/server/index.js'),
  'scripts/runtime-control.mjs': () => import('../../scripts/runtime-control.mjs'),
  'modules/inbox/server/index.ts': () => import('../../modules/inbox/server/index.js'),
  'server/backup-extras.ts': () => import('../../server/backup-extras.js'),
  'modules/documents/server/index.ts': () => import('../../modules/documents/server/index.js'),
  'server/local-service.ts': () => import('../../server/local-service.js'),
};

/** 主线起就退成“其他操作”或 /api 的（不是入口漏加载）：路由、为什么。补上了测试会提醒删 */
const knownGaps: { route: string; why: string }[] = [
  { route: 'GET /health', why: '健康检查没有登记叫法' },
  { route: 'GET /guide', why: '使用手册没有登记叫法' },
  { route: 'POST /stock_items/batch', why: '叫法是“批量归档或恢复”；记录地址每段只留小写字母、数字、-，stock_items 变成 stockitems，不是已知接口' },
];
const isKnown = (route: string) => knownGaps.some((g) => g.route === route);

/** 在一份新的模块图里依次执行这几个加载，返回这份图里的基础入口 */
async function isolatedCore(loaders: (() => Promise<unknown>)[]) {
  const tag = randomUUID();
  const selfUrl = import.meta.url;
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      const res = nextResolve(specifier, context);
      const fromIsolated = context.parentURL === selfUrl || (context.parentURL?.includes(tag) ?? false);
      if (fromIsolated && res.url.startsWith('file:') && !res.url.includes('/node_modules/')) {
        const url = new URL(res.url);
        if (url.searchParams.get('isolated') !== tag) {
          url.searchParams.set('isolated', tag);
          return { ...res, url: url.href };
        }
      }
      return res;
    },
  });
  try {
    for (const load of loaders) await load();
    return await import('../../modules/core/server/index.js');
  } finally {
    hooks.deregister();
  }
}
type Core = Awaited<ReturnType<typeof isolatedCore>>;

/** 用这份图的出错记录给每条路由记一条没登录的 500，返回记下的叫法或地址退了的路由（“方法 地址模板”） */
function fallbacks(core: Core) {
  const log = new core.ProblemLog();
  try {
    return serverRouteList().flatMap(({ method, path }) => {
      const res = Object.assign(new EventEmitter(), { statusCode: 500, locals: {}, json: () => res });
      const req = { method, originalUrl: '/api' + path.replace(/:id/g, '12') };
      const who = { actorOf: () => null, clientOf: () => '' };
      // 每条路由一个新的记录器（各自限量），按 express 中间件的样子调：请求、回答、下一步
      Reflect.apply(core.recordFailedRequests(log, who), undefined, [req, res, () => {}]);
      res.json();
      res.emit('finish');
      const recorded = log.list({ limit: 1 }).items[0];
      assert.ok(recorded, method + ' ' + path + ' 没记下出错记录');
      return recorded.operation === '其他操作' || recorded.path === '/api' ? [method + ' ' + path] : [];
    });
  } finally {
    log.close();
  }
}

const entry = await isolatedCore(Object.values(entryLoaders));
const appOnly = await isolatedCore([entryLoaders['server/app.ts']]);

test('上面写的加载清单和 server/index.ts 源码里的引用一致（它加了、删了引用，这里跟着改）', () => {
  const imports = refsOf('server/index.ts')
    .filter((r) => r.how === 'import' && !r.typeOnly && r.target)
    .map((r) => r.target ?? '');
  assert.deepEqual(Object.keys(entryLoaders), [...new Set(imports)]);
});

test('照正式入口加载：服务端挂的每条路由出错时记下的操作叫法都不是“其他操作”，地址不退成 /api', () => {
  assert.ok(serverRouteList().length > 100);
  const found = fallbacks(entry);
  assert.deepEqual(
    found.filter((r) => !isKnown(r)),
    [],
    '这些路由所属模块的 operation-labels 没登记叫法或资源，或没随 server/index.ts 加载',
  );
  assert.deepEqual(
    knownGaps.filter((g) => !found.includes(g.route)).map((g) => g.route),
    [],
    '这些已经不退了，从 knownGaps 删掉',
  );
});

test('回归：隔离的模块图不受同进程已加载的模块影响，只加载 server/app.ts 时账号的地址就退成“其他操作”', () => {
  const extra = fallbacks(appOnly).filter((r) => !isKnown(r));
  assert.ok(extra.length > 0, '只加载 server/app.ts 也认出了账号的叫法：隔离没生效，上一条的断言就是空的');
  assert.deepEqual(extra.filter((r) => !r.includes(' /auth/')), []);
});

test('照正式入口加载：试执行观察表与加载了全部业务模块的隔离夹具一致', () => {
  const expected = registries.rehearsalTables.names().sort();
  assert.ok(expected.length > 10, '测试夹具要加载各业务模块的观察登记');
  assert.deepEqual(entry.registries.rehearsalTables.names().sort(), expected);
});
