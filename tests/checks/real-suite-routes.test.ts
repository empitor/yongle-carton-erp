// 真实模型套件（scripts/ui-check/real-*.mjs）不连模型也能查的一件事：脚本里写死的 .api('/api/…') 地址服务端都还挂着。
// 删、改地址时漏改套件，跑真实模型一开头就 404（花了钱才发现）；这里按服务端实际挂的路由比，不手抄清单。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { serverRouteList } from './server-routes.js';

const dir = 'scripts/ui-check';
const literal = /\.api\('\/api(\/[^'?]*)/g;

test('真实模型套件脚本里写死的 /api 地址，服务端都挂着（以 / 结尾、后面拼编号的按前缀比）', () => {
  const used = readdirSync(dir)
    .filter((f) => f.startsWith('real-') && f.endsWith('.mjs'))
    .flatMap((f) => [...readFileSync(join(dir, f), 'utf8').matchAll(literal)].map((m) => ({ f, path: m[1] })));
  assert.ok(used.some((u) => u.path === '/assistant'), '套件读命令目录用的 GET /api/assistant 没扫到，正则或脚本变了');
  const paths = serverRouteList().map((r) => r.path);
  const mounted = (p: string) => (p.endsWith('/') ? paths.some((r) => r.startsWith(p)) : paths.includes(p));
  const missing = used.filter((u) => !mounted(u.path));
  assert.deepEqual(missing.map((u) => u.f + '：/api' + u.path), [], '服务端没有这些地址');
});
