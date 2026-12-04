// 初始化清空识别工作区分两步（modules/import/server/workspace-files.ts 的 stageAllWorkspaces）：先搬进 _deleting，
// 办成了再真删，没办成搬回去。不管哪一步出岔子，原件都不能丢；到货识别只在真删时才停。
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { localAdministratorActor } from '../../core/server/index.js';
import { pageActor } from '../../../tests/support/actor-fixture.js';
import { importWorkspace, testImports } from '../../../tests/support/order-import-fixture.js';

const admin = () => localAdministratorActor({ ...pageActor({ id: 'fictional-admin', name: '虚构管理员', permissions: ['business:edit'] }), role: 'super_admin' });

test('搬回原处失败的那份：一直算正在删除，再初始化被拦下，留在 _deleting 里的原件不被删掉', async () => {
  const f = importWorkspace();
  try {
    const w = await f.upload();
    const active = join(f.directory, w.id),
      stage = join(f.directory, '_deleting', w.id);
    const first = f.manager.stageAllWorkspaces(admin());
    // 原处被占住（虚构的一个非空目录），搬回失败
    mkdirSync(active, { recursive: true });
    writeFileSync(join(active, 'fictional-blocker.txt'), 'x');
    const logged = quietErrors(() => first.restore());
    assert.equal(logged, 1, '搬不回记了日志');
    rmSync(active, { recursive: true, force: true });
    assert.throws(() => f.manager.stageAllWorkspaces(admin()), /1 份识别文件上次没搬回原处，要重启服务后才会自动搬回/);
    assert.deepEqual(readdirSync(stage), ['original'], '原件还在 _deleting 里');
  } finally {
    f.close();
  }
});

test('_deleting 里留着库里还有记录的那份（单份删除搬回失败留下的）：算搬不动，不删它', async () => {
  const f = importWorkspace();
  try {
    const w = await f.upload();
    const stage = join(f.directory, '_deleting', w.id);
    mkdirSync(join(f.directory, '_deleting'), { recursive: true });
    renameSync(join(f.directory, w.id), stage);
    const staged = f.manager.stageAllWorkspaces(admin());
    assert.deepEqual(staged.failed, [w.id]);
    staged.restore();
    assert.deepEqual(readdirSync(stage), ['original'], '原件还在');
    assert.equal(existsSync(join(f.directory, w.id)), false);
  } finally {
    f.close();
  }
});

test('到货识别只在真删时才停：搬走又搬回的不停，真删的停', async () => {
  const aborted: string[] = [];
  const f = importWorkspace();
  mock.method(f.manager.options.receiptAi, 'abort', (sourceId: string) => void aborted.push(sourceId));
  try {
    const uploaded = await f.upload();
    const w = f.manager.load(uploaded.id);
    w.arrivalSourceId = 'fictional-arrival-source';
    f.manager.save(w, w.revision, 'fictional-link');
    f.manager.stageAllWorkspaces(admin()).restore();
    assert.deepEqual(aborted, [], '搬回去了，识别接着跑');
    const staged = f.manager.stageAllWorkspaces(admin());
    assert.deepEqual(aborted, [], '搬的时候不停');
    assert.equal(staged.commit().count, 1);
    assert.deepEqual(aborted, ['fictional-arrival-source']);
  } finally {
    f.close();
  }
});

test('启动时有一份搬不回原处（原处被占着）：照常启动、别的照常，这份留着不动、记一行日志，再初始化被拦下', async () => {
  const f = importWorkspace();
  try {
    const stuck = await f.upload(),
      other = await f.upload(Buffer.from('%PDF-虚构另一份'), '虚构另一份.pdf');
    const active = join(f.directory, stuck.id),
      stage = join(f.directory, '_deleting', stuck.id);
    mkdirSync(join(f.directory, '_deleting'), { recursive: true });
    renameSync(active, stage);
    renameSync(join(f.directory, other.id), join(f.directory, '_deleting', other.id));
    mkdirSync(active);
    writeFileSync(join(active, 'fictional-blocker.txt'), 'x');
    f.manager.close();
    const lines: string[] = [];
    const original = console.error;
    console.error = (line: unknown) => void lines.push(String(line));
    try {
      f.manager = testImports({ directory: f.directory, settings: f.settings });
    } finally {
      console.error = original;
    }
    assert.equal(lines.length, 1);
    assert.match(lines[0], new RegExp('识别文件 ' + stuck.id + ' .*没搬回原处'));
    assert.deepEqual(readdirSync(stage), ['original'], '留在原地没动');
    assert.ok((await f.manager.original(other.id)).bytes.length, '别的照常搬回');
    assert.throws(() => f.manager.stageAllWorkspaces(admin()), /1 份识别文件上次没搬回原处/);
  } finally {
    f.close();
  }
});

/** 跑 job，期间的 console.error 不打出来，返回记了几次 */
function quietErrors(job: () => void) {
  const original = console.error;
  let calls = 0;
  console.error = () => void calls++;
  try {
    job();
  } finally {
    console.error = original;
  }
  return calls;
}
