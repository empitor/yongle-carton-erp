// 财务权限检查的类型约束（modules/finance/server/base/core.ts 的 financeActor）：只收财务权限名。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { financeActor } from '../server/base/core.js';
import { pageActor } from '../../../tests/support/actor-fixture.js';

const sales = pageActor({ id: 'fictional-sales', name: '虚构业务员', role: 'admin' as const, permissions: ['business:edit'] });
const accountant = pageActor({ id: 'fictional-finance', name: '虚构会计', role: 'admin' as const, permissions: ['finance:view'] });

test('financeActor 放行财务权限账号、拒绝只有业务权限的账号', () => {
  assert.equal(financeActor(accountant, 'finance:view'), accountant);
  assert.throws(() => financeActor(sales, 'finance:view'), /没有执行此操作的权限/);
});

// 权限名写错必须编译不过：由 npm run typecheck 守，哪天能编译了 tsc 报“没用上的 @ts-expect-error”。
const typeOnly = (_check: () => unknown) => undefined;
typeOnly(() => {
  // @ts-expect-error 财务的检查只收财务权限
  financeActor(sales, 'business:edit');
});
