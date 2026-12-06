// 插座 systemForApp（服务端，插座在 modules/system/server/sockets/system-for-app.ts）：只经 modules/system/server/index.ts 拿插座值。
// 使用手册的地址要登录、登录后给手册；运行日志抄下进程的输出、撤掉后不再抄；读代码的范围是程序目录、真实数据目录列为禁区。
// 运行日志写在临时目录；测试进程的 DB_PATH 指向临时目录。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, sep } from 'node:path';
import { z } from 'zod';
import { systemForApp } from '../../server/index.js';
import { fixedAuth, mountRouter } from '../../../../tests/support/http-fixture.js';
import { pageActor } from '../../../../tests/support/actor-fixture.js';

const staff = pageActor({ id: 'guide-staff', name: '虚构业务员', permissions: ['business:edit'], role: 'admin' });

test('使用手册的地址：没登录回 401，登录后给手册（标题、开头、各章）', async () => {
  const signedOut = await mountRouter('/api/guide', systemForApp.manualRouter(undefined));
  const signedIn = await mountRouter('/api/guide', systemForApp.manualRouter(fixedAuth(staff)));
  try {
    assert.equal((await fetch(signedOut.api + '/guide')).status, 401);
    const answer = await fetch(signedIn.api + '/guide');
    assert.equal(answer.status, 200);
    const manual = z.object({ title: z.string(), intro: z.string(), sections: z.array(z.unknown()) }).parse(await answer.json());
    assert.ok(manual.title && manual.sections.length > 0);
  } finally {
    await Promise.all([signedOut.close(), signedIn.close()]);
  }
});

test('运行日志：默认在业务库目录的 logs/run.log；抄下进程的输出，撤掉后不再抄', () => {
  assert.ok(systemForApp.runLog.defaultPath().endsWith(join('logs', 'run.log')));
  const dir = mkdtempSync(join(tmpdir(), 'erp-run-log-'));
  const log = systemForApp.runLog.capture(join(dir, 'run.log'));
  try {
    process.stderr.write('虚构的出错输出一行\n');
  } finally {
    log.stop();
  }
  try {
    process.stderr.write('撤掉以后的输出\n');
    const texts = log.lines().map((l) => [l.stream, l.text]);
    assert.deepEqual(texts.filter(([, text]) => text.includes('虚构的出错输出一行')), [['错误', '虚构的出错输出一行']]);
    assert.ok(!texts.some(([, text]) => text.includes('撤掉以后的输出')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('读程序代码的范围：程序目录（有 package.json），禁区是绝对路径、不含程序目录本身', () => {
  const scope = systemForApp.programSource();
  assert.ok(existsSync(join(scope.root, 'package.json')));
  assert.ok(scope.denied.length > 0);
  for (const path of scope.denied) {
    assert.ok(isAbsolute(path));
    assert.notEqual(path + sep, scope.root + sep);
  }
});
