// 插座 systemForAssistant：系统资料交给助手的五条只读工具（guide.read、source.search、source.read、diagnostics.errors、logs.read）。
// 名字、只读、参数校验、读出来的样子和权限；重写系统资料时靠这些测试判断插座有没有接对。
// 全部用临时目录和 :memory: 库、虚构内容；读程序代码用临时目录拼的假程序目录。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { ProblemLog, Store, type Actor, type toolKit } from '../../../core/server/index.js';
import { systemForAssistant } from '../../server/index.js';
import { pageActor } from '../../../../tests/support/actor-fixture.js';
import { readAs } from '../../../../tests/support/read-result.js';

const names = ['diagnostics.errors', 'guide.read', 'logs.read', 'source.read', 'source.search'];
const boss = pageActor({ id: 'system-boss', name: '虚构老板', permissions: ['business:edit'], role: 'super_admin' });
const staff = pageActor({ id: 'system-staff', name: '虚构业务员', permissions: ['business:edit'], role: 'admin' });
const unused = () => {
  throw new Error('系统资料的工具不该回外壳调用');
};
const shell: toolKit.ToolShell = { read: unused, prepare: unused, commit: unused, recordCard: unused };
const status = (code: number) => (e: unknown) => z.looseObject({ status: z.literal(code) }).safeParse(e).success;

function tool(name: string) {
  const found = systemForAssistant.tools.find((t) => t.name === name);
  if (!found) throw new Error('没有这个工具：' + name);
  return found;
}

/** 临时目录里拼的假程序目录、运行日志、出错记录；work 拿到按工具名读的函数 */
function withScene(work: (read: (name: string, args: unknown, who: Actor | null) => unknown, problems: ProblemLog) => void) {
  const base = mkdtempSync(join(tmpdir(), 'erp-system-socket-'));
  const store = new Store(':memory:');
  try {
    const root = join(base, 'program');
    mkdirSync(join(root, 'modules/core/server'), { recursive: true });
    writeFileSync(join(root, 'modules/core/server/receive.ts'), '// 虚构\nexport const 到货 = 1;\n// 虚构的出错原话\n');
    // 替身运行日志：工具只读 lines()（运行日志本身怎么记、怎么读回来在 diagnostics-reading.test.ts 测）
    const logged: { time: string; stream: '输出' | '错误'; text: string }[] = [
      { time: '2026-12-01T08:00:00.000Z', stream: '输出', text: '虚构启动完成' },
      { time: '2026-12-01T08:00:01.000Z', stream: '错误', text: '虚构的出错：连不上' },
    ];
    const runLog = { lines: () => logged };
    const problems = new ProblemLog();
    const services = { problems, runLog, source: { root, denied: [join(base, 'data')] } };
    work((name, args, who) => {
      const run = tool(name).check(args).read;
      if (!run) throw new Error(name + ' 不是只读工具');
      return run({ store, services, tools: shell }, who);
    }, problems);
  } finally {
    store.close();
    rmSync(base, { recursive: true, force: true });
  }
}

test('五条工具，名字固定；都只读、不能写，各有说明', () => {
  const { tools } = systemForAssistant;
  assert.deepEqual(tools.map((t) => t.name).sort(), names);
  assert.deepEqual(tools.map((t) => t.risk), names.map(() => 'read'));
  assert.deepEqual(tools.filter((t) => t.commit || t.confirmed || t.offers).map((t) => t.name), []);
  assert.equal(new Set(tools.map((t) => t.description)).size, names.length, '说明不能都一样');
});

test('参数：多给的、超出上限的被拒，条数有默认值', () => {
  assert.throws(() => tool('guide.read').check({ section: '' }));
  assert.throws(() => tool('source.search').check({ text: '一' }), '找的字至少两个字');
  assert.deepEqual(tool('source.search').check({ text: '虚构' }).args, { text: '虚构', limit: 50 });
  assert.throws(() => tool('source.read').check({ file: 'a.ts', extra: 1 }));
  assert.deepEqual(tool('logs.read').check({}).args, { lines: 200 });
  assert.throws(() => tool('logs.read').check({ lines: 1001 }));
  assert.throws(() => tool('diagnostics.errors').check({ source: 'mail' }));
});

test('guide.read：不传章节给目录，传章名给那一章，找不到的说没有', () =>
  withScene((read) => {
    const chapters = readAs(read('guide.read', {}, boss), { 章节: z.array(z.string()) }).章节;
    assert.ok(chapters.length > 0);
    assert.equal(readAs(read('guide.read', { section: chapters[0] }, boss), { 章节: z.string() }).章节, chapters[0]);
    assert.throws(() => read('guide.read', { section: '虚构的不存在的词语甲乙丙' }, boss), status(404));
  }));

test('source.search、source.read：找得到、读得出；越出程序目录、不是超级管理员都被拒', () =>
  withScene((read) => {
    const found = readAs(read('source.search', { text: '虚构的出错原话' }, boss), { 找到: z.array(z.looseObject({})) });
    assert.deepEqual(found.找到.map((m) => [m.文件, m.行号]), [['modules/core/server/receive.ts', 3]]);
    const file = readAs(read('source.read', { file: 'modules/core/server/receive.ts', from: 2, to: 2 }, boss), {});
    assert.deepEqual(file.内容, [{ 行号: 2, 内容: 'export const 到货 = 1;' }]);
    assert.throws(() => read('source.read', { file: '../outside.ts' }, boss), status(403));
    assert.throws(() => read('source.search', { text: '虚构' }, staff), status(403));
  }));

test('logs.read：不传条件看最后几行，传 text 就是找；只给超级管理员', () =>
  withScene((read) => {
    const lines = readAs(read('logs.read', { lines: 10 }, boss), { 行: z.array(z.looseObject({})) }).行;
    assert.deepEqual(lines.map((l) => l.内容), ['虚构启动完成', '虚构的出错：连不上']);
    const found = readAs(read('logs.read', { text: '连不上' }, boss), { 共: z.number() });
    assert.equal(found.共, 1);
    assert.throws(() => read('logs.read', {}, staff), status(403));
  }));

test('diagnostics.errors：给中文的出错记录；没登录被拒', () =>
  withScene((read, problems) => {
    problems.record({ source: 'server', account: staff.name, operation: '虚构保存', category: '数据规则', status: 400, message: '虚构的拒绝原因' });
    const errors = readAs(read('diagnostics.errors', {}, boss), { 共: z.number(), 列表: z.array(z.looseObject({})) });
    assert.equal(errors.共, 1);
    assert.equal(errors.列表[0].给用户的话, '虚构的拒绝原因');
    assert.throws(() => read('diagnostics.errors', {}, null), status(401));
  }));
