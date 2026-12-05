// 界面实测的临时目录用完就删（scripts/ui-check/temp-dirs.mjs、processes.mjs）：
// 进程正常结束、出错退出、process.exit 时删自己的；停隔离实例是断开通道，它照常退出、删自己的；
// 被强行结束留下的，下次启动按名字里的进程号认出主人不在了再删，流程输出先删构建和各组工作目录、截图留一天。
// 目录都建在每条测试自己的临时目录里，不碰系统临时目录里别的东西。
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { once } from 'node:events';
import { KEEP_OUTPUT_MS, sweepLeftovers } from '../../scripts/ui-check/temp-dirs.mjs';
import { spawnLinked, stopChild } from '../../scripts/ui-check/processes.mjs';

const TEMP_DIRS = import.meta.resolve('../../scripts/ui-check/temp-dirs.mjs');

function sandbox() {
  const root = mkdtempSync(join(tmpdir(), 'erp-cleanup-test-'));
  return { root, close: () => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) };
}
/** 子进程里跑的一段：在 root 下建一个 Chrome 配置目录、登记退出时删，打印目录，再做 then 那一段 */
const owning = (root, then) =>
  `const { ownTempDir, removeAtExit } = await import(${JSON.stringify(TEMP_DIRS)});
   const dir = ownTempDir('chrome', ${JSON.stringify(root)});
   removeAtExit(dir);
   console.log(dir);
   ${then}`;
const run = (code) => spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' });
/** 一个已经结束了的进程号 */
async function deadPid() {
  const child = spawn(process.execPath, ['-e', '']);
  await once(child, 'exit');
  return child.pid;
}

test('进程正常结束、没接住的出错、process.exit：退出时都删掉自己的临时目录', () => {
  const s = sandbox();
  try {
    for (const [how, then, code] of [
      ['正常结束', '', 0],
      ['没接住的出错', "throw new Error('虚构的出错');", 1],
      ['process.exit', 'process.exit(3);', 3],
    ]) {
      const r = run(owning(s.root, then));
      assert.equal(r.status, code, how + '：' + r.stderr);
      const dir = r.stdout.trim();
      assert.match(dir, /erp-chrome-p\d+-[A-Za-z0-9]{6}$/, how);
      assert.equal(existsSync(dir), false, how + '：退出后目录还在');
    }
  } finally {
    s.close();
  }
});

test('停子进程是断开通道：子进程（照 server.mts 收到断开就退出）照常退出、删掉自己的临时目录，不是被强行结束', async () => {
  const s = sandbox();
  const child = spawnLinked([
    '--input-type=module',
    '-e',
    owning(s.root, "process.once('disconnect', () => process.exit(0)); setInterval(() => {}, 1000);"),
  ]);
  try {
    const [line] = await once(child.stdout, 'data');
    const dir = String(line).trim();
    assert.equal(existsSync(dir), true);
    await stopChild(child);
    assert.equal(child.exitCode, 0, '是自己退出的');
    assert.equal(existsSync(dir), false);
  } finally {
    child.kill();
    s.close();
  }
});

test('被强行结束的进程留下的目录：下次启动时按进程号认出主人不在了，删掉', async () => {
  const s = sandbox();
  const child = spawn(process.execPath, ['--input-type=module', '-e', owning(s.root, 'setInterval(() => {}, 1000);')]);
  try {
    const [line] = await once(child.stdout, 'data');
    const dir = String(line).trim();
    assert.deepEqual(sweepLeftovers(s.root), [], '主人还在，不删');
    // Windows 上就是 TerminateProcess：什么退出处理都不跑，目录留下
    child.kill('SIGKILL');
    await once(child, 'exit');
    assert.equal(existsSync(dir), true);
    assert.deepEqual(sweepLeftovers(s.root), [basename(dir)]);
    assert.equal(existsSync(dir), false);
  } finally {
    child.kill('SIGKILL');
    s.close();
  }
});

test('启动时清残留：主人不在的删掉；主人还在的、名字不带进程号的、别人的不动；流程输出先删构建和各组工作目录、满一天整个删', async () => {
  const s = sandbox();
  try {
    const dead = await deadPid();
    const make = (name, ...inside) => {
      const dir = join(s.root, name);
      mkdirSync(dir);
      for (const entry of inside)
        if (entry.endsWith('/')) mkdirSync(join(dir, entry));
        else writeFileSync(join(dir, entry), '虚构');
      return dir;
    };
    make(`erp-chrome-p${dead}-AbCd12`, 'Default/');
    make(`erp-ui-server-p${dead}-AbCd12`, 'erp-assistant-orders-x/');
    make(`erp-ui-preview-p${dead}-AbCd12`, 'dist/');
    make(`erp-chrome-p${process.pid}-AbCd12`, 'Default/');
    make('erp-chrome-AbCd12', 'Default/');
    make(`erp-test-env-p${dead}-AbCd12`);
    const fresh = make(`erp-ui-check-p${dead}-Fresh1`, 'dist/', 'group-production/', 'group-production.log', 'o01-新订单.png');
    const old = make(`erp-ui-check-p${dead}-Old123`, 'dist/', 'p01.png');
    const longAgo = new Date(Date.now() - KEEP_OUTPUT_MS - 60_000);
    utimesSync(old, longAgo, longAgo);

    const removed = sweepLeftovers(s.root).sort();
    assert.deepEqual(removed, [
      `erp-chrome-p${dead}-AbCd12`,
      `erp-ui-check-p${dead}-Old123`,
      `erp-ui-preview-p${dead}-AbCd12`,
      `erp-ui-server-p${dead}-AbCd12`,
    ]);
    assert.deepEqual(readdirSync(s.root).sort(), [
      'erp-chrome-AbCd12',
      `erp-chrome-p${process.pid}-AbCd12`,
      `erp-test-env-p${dead}-AbCd12`,
      `erp-ui-check-p${dead}-Fresh1`,
    ].sort());
    assert.deepEqual(readdirSync(fresh).sort(), ['group-production.log', 'o01-新订单.png'].sort(), '没满一天：截图和日志留着');
  } finally {
    s.close();
  }
});
