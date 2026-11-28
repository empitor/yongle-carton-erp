// 单据页（生产任务、完工记录）切分段后写进地址的那一段（src/flow/useFlowList.ts 的 flowScopeHref）：
// 按页面地址册子读回来是同一档（待处理、全部、已归档），完工记录留着 view=production，排产板不带参数。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pageParams } from '../../shared/core/index.js';
import { flowScopeHref } from '../../src/flow/useFlowList.js';

test('单据页分段写进地址：生产任务、完工记录各四档，读回来对得上', () => {
  assert.equal(flowScopeHref('task', 'board'), '#production');
  assert.equal(flowScopeHref('task', 'open'), '#production?pending=1');
  assert.equal(flowScopeHref('task', 'all'), '#production?scope=all');
  assert.equal(flowScopeHref('task', 'archived'), '#production?archived=1');
  assert.equal(flowScopeHref('production', 'archived'), '#production?view=production&archived=1');
  for (const kind of ['task', 'production'] as const)
    for (const key of ['open', 'all', 'archived']) {
      const read = pageParams('production', flowScopeHref(kind, key));
      assert.equal(read.view, kind === 'production' ? 'production' : undefined, kind + ' ' + key);
      assert.equal(read.pending, key === 'open', kind + ' ' + key);
      assert.equal(read.scope, key === 'all' ? 'all' : undefined, kind + ' ' + key);
      assert.equal(read.archived, key === 'archived', kind + ' ' + key);
    }
});
