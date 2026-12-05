// 按链接打开一张单据（单据页、从订单详情“关联单据”弹出来、到货送货页“已归档”档）：按编号单读以后，
// 种类对不上的不开；归档与否要和眼前这一档一样（从订单详情弹出来的点已归档的任务说没找到，和改前一样）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { linkedDocFit } from '../web/useFlowLaunch';

const task = { kind: 'task', archived: false } as const,
  archivedTask = { kind: 'task', archived: true } as const;
/** 生产任务页（没看已归档的那一档） */
const taskPage = { kind: 'task', mode: 'task', archived: false } as const;

test('单据页：同一类、归档与否和这一档一样才开；生产任务页的链接是完工单时切到完工记录', () => {
  assert.equal(linkedDocFit(task, taskPage), 'show');
  assert.equal(linkedDocFit(archivedTask, taskPage), null);
  assert.equal(linkedDocFit(archivedTask, { ...taskPage, archived: true }), 'show');
  assert.equal(linkedDocFit({ kind: 'production' }, taskPage), 'production');
  assert.equal(linkedDocFit({ kind: 'delivery' }, taskPage), null);
});

test('从订单详情弹出来的（看没归档的那一档）：已归档的任务不开，种类照样要对', () => {
  assert.equal(linkedDocFit(archivedTask, taskPage), null);
  assert.equal(linkedDocFit({ kind: 'delivery', archived: true }, taskPage), null);
});

test('到货、送货页“已归档”档按编号单读的那张：种类对不上的不开', () => {
  const arrivals = { kind: 'arrival', mode: 'arrival', archived: true } as const;
  assert.equal(linkedDocFit({ kind: 'arrival', archived: true }, arrivals), 'show');
  assert.equal(linkedDocFit({ kind: 'delivery', archived: true }, arrivals), null);
  assert.equal(linkedDocFit({ kind: 'production', archived: true }, arrivals), null);
});
