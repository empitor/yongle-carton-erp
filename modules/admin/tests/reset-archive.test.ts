import { rows } from '../../../tests/support/table-rows.js';
// 初始化删文件：原件归档只在清了导入台账时删；最后删，删不掉只给警告不推翻；工作区搬不动什么都不清、删不掉原件归档不删；
// 在外层事务里时工作区和原件归档都等外层提交了再删，外层回滚就搬回去、留着。
import { salesWrites } from '../../../tests/support/sales-writes.js';
import { pageActor } from '../../../tests/support/actor-fixture.js';
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import {
  Store,
  count,
  many,
  one,
  type Actor,
  localAdministratorActor,
  viaEntry,
} from '../../core/server/index.js';
import { testImports } from '../../../tests/support/order-import-fixture.js';
import { BusinessReset } from '../server/business-reset.js';
import { clearArchiveNow, deferResetCleanup } from '../server/reset-archive.js';
// 初始化时各模块清自己的表，删除时各模块配合（modules/core/server/records/deletion-rules.ts）。
// 初始化要求单据导出登记了清空规则，不引它，单独跑这个文件会报“初始化要单据导出模块配合”
import '../../finance/server/index.js';
import '../../import/server/index.js';
import '../../inbox/server/index.js';
import '../../documents/server/index.js';
import { AUDIT_SOURCE } from '../../core/shared/index.js';
import { customerSchema, productSchema } from '../../sales/shared/index.js';
import { AiSettingsManager } from '../../ai/server/index.js';
import { testProtector as protector } from '../../../tests/support/fake-deepseek.js';

const superActor = (): Actor => (pageActor({ id: 'p0', name: '虚构操作员', permissions: ['business:edit'], role: 'super_admin', superAdminMode: true, superAdminUntil: Date.now() + 60000 }));
const auditor: Actor = pageActor({ id: 'audit-fixture', name: '虚构验收员', permissions: ['business:edit'] });

const owner = () =>
  localAdministratorActor({
    ...auditor,
    role: 'super_admin',
    superAdminMode: true,
    superAdminUntil: Date.now() + 120000,
  });

/** 初始化要用识别导入的两件事（BusinessReset 第二个参数）：替身照这个写 */
type ResetImports = NonNullable<ConstructorParameters<typeof BusinessReset>[1]>;

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

/** 识别导入搬工作区的替身：搬好几份、搬不动几份，真删时删不掉几份；log 记下办了哪几步 */
function fakeStage(o: { staged?: string[]; failed?: string[]; commitFailed?: string[] }, log: string[] = []) {
  const staged = o.staged ?? [];
  return () => {
    log.push('stage');
    return {
      staged,
      failed: o.failed ?? [],
      commit: () => {
        log.push('commit');
        const failed = o.commitFailed ?? [];
        return { count: staged.length - failed.length, failed };
      },
      restore: () => void log.push('restore'),
    };
  };
}

function seedBusiness(store: Store) {
  salesWrites(store).createCustomer(customerSchema.parse({ name: '虚构初始化客户' }));
  salesWrites(store).createProduct(productSchema.parse({ name: '虚构初始化产品' }));
}

const customerCount = (store: Store) => count(store.db, 'SELECT COUNT(*) FROM customers');

const auditCount = (store: Store, action: string) =>
  count(store.db, 'SELECT COUNT(*) FROM business_audit WHERE action=?', action);

test('初始化清空导入台账时一并删除原件归档；只清工作区时不删', () => {
  const dir = mkdtempSync(join(tmpdir(), 'erp-p0-archive-')),
    archive = join(dir, 'import-archive'),
    store = new Store(':memory:'),
    settings = new AiSettingsManager({
      file: join(dir, 'ai.sqlite'),
      protector: { protect: (s) => s, unprotect: (s) => s },
    }),
    who = localAdministratorActor(superActor());
  const seed = () => {
    for (const hash of ['a'.repeat(64), 'b'.repeat(64)]) {
      mkdirSync(join(archive, hash), { recursive: true });
      writeFileSync(join(archive, hash, 'original'), '虚构原件');
    }
  };
  const withArchive = testImports({ directory: join(dir, 'ai-imports'), archiveDirectory: archive, settings });
  try {
    seed();
    new BusinessReset(store, withArchive).execute({ scope: 'ai-imports' }, who);
    assert.equal(readdirSync(archive).length, 2, '只清工作区时导入台账还在，原件归档保留');
    const result = new BusinessReset(store, withArchive).execute({ scope: 'business' }, who);
    assert.equal(result.archives, 2);
    assert.deepEqual(readdirSync(archive), [], '归档目录清空，目录本身保留');
    seed();
    assert.equal(new BusinessReset(store, withArchive).execute({ scope: 'all' }, who).archives, 2);
    assert.deepEqual(readdirSync(archive), []);
  } finally {
    withArchive.close?.();
    settings.close();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('原件归档最后删：工作区和审计都完成后才删，删不掉只记警告不推翻结果', () => {
  const store = new Store(':memory:');
  try {
    seedBusiness(store);
    const order: string[] = [];
    const imports: ResetImports = {
      stageAllWorkspaces: fakeStage({}, order),
      clearArchive: () => {
        order.push(auditCount(store, 'business-reset') === 1 ? 'archive-after-audit' : 'archive-before-audit');
        throw new Error('虚构权限不足');
      },
    };
    const result = new BusinessReset(store, imports).execute({ scope: 'all' }, owner());
    assert.deepEqual(order, ['stage', 'commit', 'archive-after-audit']);
    assert.equal(customerCount(store), 0);
    assert.equal(result.archives, 0);
    const warning = result.warnings?.[0];
    assert.ok(warning, '带回了警告');
    assert.match(warning, /业务数据已清空，但原件归档没有删干净：虚构权限不足/);
    assert.equal(auditCount(store, 'business-reset'), 1);
    assert.equal(auditCount(store, 'business-reset-warning'), 1);
  } finally {
    store.close();
  }
});

test('识别工作区有搬不动的：搬好的搬回去，业务数据、原件归档都不动（在不在外层事务里一样）', () => {
  const store = new Store(':memory:');
  try {
    let archiveCalls = 0;
    const log: string[] = [];
    const stuck: ResetImports = {
      clearArchive: () => ++archiveCalls,
      stageAllWorkspaces: fakeStage({ staged: ['fictional-ok'], failed: ['fictional-stuck'] }, log),
    };
    seedBusiness(store);
    assert.throws(() => new BusinessReset(store, stuck).execute({ scope: 'all' }, owner()), /1 份识别文件挪不动.*这次什么都没有清.*要重启服务后才会自动搬回/);
    store.db.exec('SAVEPOINT fictional_outer');
    try {
      assert.throws(() => new BusinessReset(store, stuck).execute({ scope: 'ai-imports' }, owner()), /什么都没有清/);
    } finally {
      store.db.exec('RELEASE fictional_outer');
    }
    assert.deepEqual(log, ['stage', 'restore', 'stage', 'restore']);
    assert.equal(archiveCalls, 0);
    assert.equal(customerCount(store), 1);
    assert.equal(auditCount(store, 'business-reset'), 0);
  } finally {
    store.close();
  }
});

test('在外层事务里记初始化审计出错：搬走的工作区搬回去再报错，不等重启', () => {
  const store = new Store(':memory:');
  try {
    const log: string[] = [];
    const imports: ResetImports = { clearArchive: () => 0, stageAllWorkspaces: fakeStage({ staged: ['fictional-ok'] }, log) };
    // 虚构的写审计失败（库坏了这类）：只拦初始化那一条
    store.db.exec(
      "CREATE TEMP TRIGGER fictional_audit_fails BEFORE INSERT ON business_audit WHEN NEW.action='business-reset' BEGIN SELECT RAISE(ABORT,'虚构写审计失败'); END",
    );
    store.db.exec('SAVEPOINT fictional_outer');
    try {
      assert.throws(() => new BusinessReset(store, imports).execute({ scope: 'ai-imports' }, owner()), /虚构写审计失败/);
    } finally {
      store.db.exec('ROLLBACK TO fictional_outer; RELEASE fictional_outer');
    }
    assert.deepEqual(log, ['stage', 'restore']);
  } finally {
    store.close();
  }
});

test('识别工作区有删不掉的：原件归档不删；不在事务里当场报，在外层事务里等外层提交后记一条审计', async () => {
  const store = new Store(':memory:');
  try {
    let archiveCalls = 0;
    const failing: ResetImports = {
      clearArchive: () => ++archiveCalls,
      stageAllWorkspaces: fakeStage({ staged: ['fictional-ok', 'fictional-failed'], commitFailed: ['fictional-failed'] }),
    };
    seedBusiness(store);
    assert.throws(
      () => new BusinessReset(store, failing).execute({ scope: 'all' }, owner()),
      /业务数据已清空；已清理1份AI工作区，另有1份没删掉.*原件归档暂未删除/,
    );
    assert.equal(archiveCalls, 0);
    assert.equal(auditCount(store, 'business-reset-partial'), 1);

    seedBusiness(store);
    store.db.exec('SAVEPOINT fictional_outer');
    const pending = new BusinessReset(store, failing).execute({ scope: 'all' }, owner());
    store.db.exec('RELEASE fictional_outer');
    assert.equal(pending.cleanup, 'after-commit');
    assert.equal(pending.aiImports, 2, '还没真删，按搬到一旁的份数报');
    const logged = mock.method(console, 'error', () => {});
    try {
      await tick();
    } finally {
      logged.mock.restore();
    }
    assert.equal(archiveCalls, 0, '有工作区没删掉，原件归档不删');
    assert.equal(auditCount(store, 'business-reset-partial'), 2);
    assert.equal(logged.mock.callCount(), 1);
  } finally {
    store.close();
  }
});

test('在外层事务里初始化：外层回滚就保留原件归档，外层提交后才删除', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'erp-audit-reset-')),
    archive = join(dir, 'import-archive'),
    store = new Store(':memory:'),
    settings = new AiSettingsManager({ protector }),
    imports = testImports({ directory: join(dir, 'ai-imports'), archiveDirectory: archive, settings });
  const seedArchive = () => {
    for (const hash of ['c'.repeat(64), 'd'.repeat(64)]) {
      mkdirSync(join(archive, hash), { recursive: true });
      writeFileSync(join(archive, hash, 'original'), '虚构原件');
    }
  };
  try {
    seedArchive();
    seedBusiness(store);
    store.db.exec('SAVEPOINT fictional_outer');
    const pending = new BusinessReset(store, imports).execute({ scope: 'business' }, owner());
    assert.equal(pending.cleanup, 'after-commit');
    assert.equal(readdirSync(archive).length, 2, '还在外层事务里，不能先删原件');
    store.db.exec('ROLLBACK TO fictional_outer; RELEASE fictional_outer');
    await tick();
    await tick();
    assert.equal(readdirSync(archive).length, 2, '外层回滚后导入台账还在，原件归档保留');
    assert.equal(customerCount(store), 1);
    assert.equal(auditCount(store, 'business-reset'), 0);

    store.db.exec('SAVEPOINT fictional_outer');
    new BusinessReset(store, imports).execute({ scope: 'business' }, owner());
    store.db.exec('RELEASE fictional_outer');
    await tick();
    await tick();
    assert.deepEqual(readdirSync(archive), [], '外层提交后删除原件归档');
    assert.equal(customerCount(store), 0);
    const row = one(
      store.db,
      rows.business_audit.pick({ document: true }),
      "SELECT document FROM business_audit WHERE action='business-reset-archive'",
    );
    assert.ok(row, '记了删原件归档的审计');
    assert.equal(z.object({ archives: z.number() }).parse(JSON.parse(row.document)).archives, 2);

    // 不在事务里直接调用时照旧当场删除并返回份数
    seedArchive();
    const direct = new BusinessReset(store, imports).execute({ scope: 'business' }, owner());
    assert.equal(direct.archives, 2);
    assert.equal(direct.cleanup, undefined);
    assert.deepEqual(readdirSync(archive), []);
  } finally {
    imports.close();
    settings.close();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('上一次初始化搬到一旁的工作区还没等到外层结束：再初始化一次被拦下，不把搬走的原件删掉；外层回滚后搬回原处', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'erp-reset-staged-')),
    store = new Store(':memory:'),
    settings = new AiSettingsManager({ protector }),
    imports = testImports({ directory: join(dir, 'ai-imports'), settings });
  try {
    const { workspace } = await imports.upload(Buffer.from('%PDF-虚构原件'), '虚构.pdf');
    store.db.exec('SAVEPOINT fictional_outer');
    try {
      assert.equal(new BusinessReset(store, imports).execute({ scope: 'ai-imports' }, owner()).cleanup, 'after-commit');
      assert.deepEqual(readdirSync(join(dir, 'ai-imports', '_deleting')), [workspace.id], '先搬到一旁，记录还在');
      assert.throws(() => new BusinessReset(store, imports).execute({ scope: 'ai-imports' }, owner()), /上次没搬回原处.*刚点过初始化的，稍等再试/);
    } finally {
      store.db.exec('ROLLBACK TO fictional_outer; RELEASE fictional_outer');
    }
    await tick();
    assert.deepEqual(readdirSync(join(dir, 'ai-imports', '_deleting')), []);
    assert.deepEqual((await imports.original(workspace.id)).bytes, Buffer.from('%PDF-虚构原件'), '搬回原处');
    // 搬回来以后不再算正在删除：能照常改、能再初始化
    assert.equal(new BusinessReset(store, imports).execute({ scope: 'ai-imports' }, owner()).count, 1);
    assert.equal(imports.status().workspaces.length, 0);
  } finally {
    imports.close();
    settings.close();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('初始化删原件归档直接调用：删成了记审计；删不掉只给警告不抛错；从数据管理发起的初始化审计来源是数据管理', () => {
  const store = new Store(':memory:');
  try {
    // 数据管理的地址（modules/admin/server/data-management-router.ts）给账号标上数据管理这个入口
    const who = viaEntry(owner(), AUDIT_SOURCE.dataManagement),
      resetId = randomUUID();
    assert.deepEqual(clearArchiveNow(store, who, 'business', resetId, () => 3), { archives: 3 });
    const failed = clearArchiveNow(store, who, 'business', resetId, () => {
      throw new Error('虚构权限不足');
    });
    assert.equal(failed.archives, 0);
    assert.ok(failed.warning, '带回了警告');
    assert.match(failed.warning, /原件归档没有删干净：虚构权限不足/);
    const sources = many(
      store.db,
      rows.business_audit.pick({ action: true, source: true }),
      "SELECT action,source FROM business_audit WHERE action LIKE 'business-reset%' ORDER BY id",
    ).map((r) => r.action + '/' + r.source);
    assert.deepEqual(sources, ['business-reset-archive/data-management', 'business-reset-warning/data-management']);
    // 数据管理窗口（不带 by）清空业务数据：审计来源是数据管理，不是助手
    new BusinessReset(store, undefined).execute({ scope: 'business' }, who);
    assert.equal(
      one(store.db, rows.business_audit.pick({ source: true }), "SELECT source FROM business_audit WHERE action='business-reset'")?.source,
      AUDIT_SOURCE.dataManagement,
    );
  } finally {
    store.close();
  }
});

// 审计记不上（这里用关掉的库造出来）不推翻删原件归档的结果，只在服务端日志留下没记上的那一笔
test('原件删成了、审计记不上：照样回删了几份，日志写明审计没记上', (t) => {
  const logged = t.mock.method(console, 'error', () => {});
  const store = new Store(':memory:');
  store.close();
  assert.deepEqual(clearArchiveNow(store, owner(), 'business', randomUUID(), () => 3), { archives: 3 });
  assert.equal(logged.mock.callCount(), 1);
  assert.match(String(logged.mock.calls[0].arguments[0]), /原件归档已删除，审计没有记上/);
});

test('原件删不掉、警告的审计也记不上：照样回警告不抛错，日志里有警告原文', (t) => {
  const logged = t.mock.method(console, 'error', () => {});
  const store = new Store(':memory:');
  store.close();
  const failed = clearArchiveNow(store, owner(), 'business', randomUUID(), () => {
    throw new Error('虚构权限不足');
  });
  assert.equal(failed.archives, 0);
  assert.ok(failed.warning, '带回了警告');
  assert.match(failed.warning, /原件归档没有删干净：虚构权限不足/);
  assert.equal(logged.mock.callCount(), 1);
  assert.match(String(logged.mock.calls[0].arguments[0]), /原件归档没有删干净：虚构权限不足.*审计没有记上/);
});

test('等外层提交再删文件时库已经关了：没法核对提没提交，按回滚办（工作区搬回去、原件留着下次初始化再清）', async () => {
  const store = new Store(':memory:');
  const log: string[] = [];
  deferResetCleanup({
    store,
    resetId: randomUUID(),
    auditRow: 1,
    committed: () => void log.push('committed'),
    rolledBack: () => void log.push('rolled-back'),
  });
  store.close();
  await tick();
  await tick();
  assert.deepEqual(log, ['rolled-back']);
});

test('第一次看时外层事务还没结束：过一会儿再看，还没结束就接着等，提交以后才删原件', (t) => {
  t.mock.timers.enable({ apis: ['setImmediate', 'setTimeout'] });
  const store = new Store(':memory:');
  let calls = 0;
  const imports: ResetImports = {
    stageAllWorkspaces: fakeStage({}),
    clearArchive: () => ++calls,
  };
  try {
    seedBusiness(store);
    store.db.exec('SAVEPOINT fictional_outer');
    assert.equal(new BusinessReset(store, imports).execute({ scope: 'business' }, owner()).cleanup, 'after-commit');
    t.mock.timers.tick(0);
    assert.equal(calls, 0, '第一次看：还在外层事务里，不删');
    t.mock.timers.runAll();
    assert.equal(calls, 0, '过一会儿再看：外层还没结束，接着等');
    store.db.exec('RELEASE fictional_outer');
    t.mock.timers.runAll();
    assert.equal(calls, 1, '外层提交后，下一次再看时删了');
  } finally {
    store.close();
  }
});
