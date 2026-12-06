// 插座 adminForAssistant 的工具：助手拿它们拼工具目录。名字和种类，读工具读得出记录，写工具出方案、执行后库里变了，
// 本机数据管理的几条只给本机最高管理员。重写数据管理时靠这些测试判断插座有没有接对。全部是虚构数据，只用内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { adminForAssistant } from '../../server/index.js';
import { businessBase } from '../../../../tests/support/business-base-fixture.js';
import { owner } from '../../../../tests/support/data-management-fixture.js';
import { clerk } from '../../../../tests/support/flow-fixture.js';
import { readAs } from '../../../../tests/support/read-result.js';
import { salesWrites } from '../../../../tests/support/sales-writes.js';
import { adminTools } from './admin-for-assistant-run.js';
// 清空预览数各模块的表（各模块清自己的表），单独跑这个文件也要把这几个模块加载上
import '../../../finance/server/index.js';
import '../../../inbox/server/index.js';
import '../../../documents/server/index.js';

const reads = ['records.summarize', 'records.search', 'records.get', 'management.delete_preview', 'management.context', 'management.reset_preview'];
const writes = [
  'records.propose_save', 'records.delete', 'records.propose_batch_lifecycle', 'records.propose_lifecycle',
  'management.workspaces', 'management.execute', 'management.reset',
];
const record = z.looseObject({ id: z.number(), notes: z.string().optional(), archived: z.boolean().optional() });

test('13 条工具：只读的和写的各是这几条，写的都能按方案执行，各有说明；识别工作区列出是直接执行的', () => {
  const { tools } = adminForAssistant;
  assert.deepEqual(tools.map((t) => t.name).sort(), [...reads, ...writes].sort());
  assert.deepEqual(tools.filter((t) => t.risk === 'read').map((t) => t.name).sort(), [...reads].sort());
  assert.deepEqual(tools.filter((t) => t.risk !== 'read' && !t.commit).map((t) => t.name), [], '写工具都能按方案执行');
  assert.deepEqual(tools.filter((t) => t.offers).map((t) => [t.name, t.offers]), [['management.workspaces', { run: true, card: false }]]);
  assert.equal(new Set(tools.map((t) => t.description)).size, tools.length, '说明不能都一样');
});

test('records.*：查、读一条、汇总读得出记录；改一条出方案（不动库），执行后改了；归档单条和批量（回外壳出每条的方案）', () => {
  const who = owner(),
    base = businessBase(who),
    t = adminTools(base.store);
  try {
    const c = base.customer({ name: '虚构插座客户' }),
      other = base.customer({ name: '虚构插座客户乙' });
    const found = readAs(t.read(who, 'records.search', { module: 'customers', filters: { q: '虚构插座客户' } }), {
      total: z.number(),
      results: z.array(z.object({ record, url: z.string() })),
    });
    assert.equal(found.total, 2);
    assert.deepEqual(found.results.map((r) => r.url).sort(), ['#customers?record=' + c.id, '#customers?record=' + other.id].sort());
    const get = () => readAs(t.read(who, 'records.get', { module: 'customers', id: c.id }), { record, url: z.string() }).record;
    assert.equal(get().id, c.id);
    assert.ok(t.read(who, 'records.summarize', { module: 'customers' }));
    assert.throws(() => t.read(null, 'records.get', { module: 'customers', id: c.id }), /登录/);

    const save = t.plan(who, 'records.propose_save', { module: 'customers', id: c.id, patch: { notes: '虚构插座备注' } });
    assert.equal(save.plan.label, '修改客户');
    assert.notEqual(get().notes, '虚构插座备注', '出方案不动库');
    save.commit();
    assert.equal(get().notes, '虚构插座备注');

    const archive = t.plan(who, 'records.propose_lifecycle', { module: 'customers', id: c.id, action: 'archive' });
    assert.equal(archive.plan.label, '归档客户');
    assert.equal(get().archived, false, '归档的试执行回滚了');
    archive.commit();
    assert.equal(get().archived, true);
    const batch = t.plan(who, 'records.propose_batch_lifecycle', { module: 'customers', ids: [c.id, other.id], action: 'restore' });
    assert.equal(batch.plan.label, '批量恢复客户');
    assert.equal(readAs(batch.plan.args, { children: z.array(z.looseObject({})) }).children.length, 2, '每条一份方案');
  } finally {
    t.close();
    base.store.close();
  }
});

test('records.delete：出删除方案带删除预览的范围摘要，数据版本对得上；执行后那条没了', () => {
  const who = owner(),
    base = businessBase(who),
    t = adminTools(base.store);
  try {
    const c = base.customer({ name: '虚构待删客户' });
    const del = t.plan(who, 'records.delete', { module: 'customers', id: c.id });
    assert.equal(del.plan.tool, 'records.delete');
    const digest = readAs(del.plan.args, { deletionDigest: z.string() }).deletionDigest;
    assert.equal(readAs(del.stamp(), { digest: z.string() }).digest, digest);
    del.commit();
    assert.equal(salesWrites(base.store).customers().some((x) => x.id === c.id), false);
  } finally {
    t.close();
    base.store.close();
  }
});

test('management.*：删除预览、查删改影响（工具的一方给的）、清空预览不删东西；只给本机最高管理员', () => {
  const who = owner(),
    base = businessBase(who),
    asked: unknown[] = [];
  const t = adminTools(base.store, (_store, module, id, by) => (asked.push([module, id, by.id]), { module, id }));
  try {
    const c = base.customer({ name: '虚构预览客户' });
    assert.ok(readAs(t.read(who, 'management.delete_preview', { module: 'customers', items: [{ id: c.id, version: c.version }] }), { digest: z.string() }).digest);
    assert.deepEqual(t.read(who, 'management.context', { module: 'customers', id: c.id }), { module: 'customers', id: c.id });
    assert.deepEqual(asked, [['customers', c.id, who.id]]);
    assert.throws(() => t.read(clerk, 'management.context', { module: 'customers', id: c.id }), /本机最高管理员/);

    const preview = readAs(t.read(who, 'management.reset_preview', { scope: 'all' }), {
      total: z.number(),
      workspaces: z.number(),
      message: z.string(),
    });
    assert.ok(preview.total >= 1);
    assert.equal(preview.workspaces, 0);
    assert.equal(preview.message, '这只是预览，什么都没删。');
    assert.equal(readAs(t.read(who, 'management.reset_preview', { scope: 'business' }), { workspaces: z.undefined() }).workspaces, undefined);
    assert.throws(() => t.read(who, 'management.reset_preview', { scope: 'nope' }));
    assert.throws(() => t.read(clerk, 'management.reset_preview', { scope: 'business' }), /仅已登录的本机最高管理员可操作/);
    assert.equal(salesWrites(base.store).customers().length, 1, '预览什么都没删');
  } finally {
    t.close();
    base.store.close();
  }
});

test('management.execute：出方案（标题用中文动作）不动库、数据版本带本机管理员；执行后改了。识别工作区列出直接执行，出卡片不行', () => {
  const who = owner(),
    base = businessBase(who),
    t = adminTools(base.store);
  try {
    const c = base.customer({ name: '虚构命令客户' });
    const command = {
      requestId: randomUUID(),
      module: 'customers',
      action: 'update',
      items: [{ id: c.id, version: c.version }],
      patch: { notes: '虚构命令备注' },
      reason: '虚构维护',
    };
    const run = t.plan(who, 'management.execute', command);
    assert.equal(run.plan.label, '数据管理：修改客户 1 条');
    assert.equal(run.plan.highRisk, false);
    assert.equal(readAs(run.stamp(), { administrator: z.string() }).administrator, who.id);
    const notes = () => salesWrites(base.store).customers().find((x) => x.id === c.id)?.notes;
    assert.notEqual(notes(), '虚构命令备注');
    run.commit();
    assert.equal(notes(), '虚构命令备注');
    assert.throws(() => t.plan(clerk, 'management.execute', { ...command, requestId: randomUUID() }), /本机最高管理员/);

    assert.deepEqual(t.run(who, 'management.workspaces', { action: 'list' }), {
      active: [],
      archived: [],
      unreadable: [],
      message: '已查询实际识别工作区',
    });
    assert.throws(() => t.plan(who, 'management.workspaces', { action: 'list' }), /列出识别工作区不用确认卡片/);
  } finally {
    t.close();
    base.store.close();
  }
});
