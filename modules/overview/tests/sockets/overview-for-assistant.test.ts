// 插座 overviewForAssistant：业务总览交给助手的两条只读工具（history.records、overview.get）、卡片上把引用换成名称的 historyRefs、查删改影响的 recordContext。
// 名字、只读、参数校验、读出来的样子和权限；重写业务总览时靠这些测试判断插座有没有接对。全部是虚构数据，只用内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z } from 'zod';
import { Store, type Actor, type toolKit } from '../../../core/server/index.js';
import { overviewForAssistant } from '../../server/index.js';
import { pageActor } from '../../../../tests/support/actor-fixture.js';
import { businessBase, manualWrite } from '../../../../tests/support/business-base-fixture.js';
import { readAs } from '../../../../tests/support/read-result.js';

const names = ['history.records', 'overview.get'];
const staff = pageActor({ id: 'overview-staff', name: '虚构业务员', permissions: ['business:edit'], role: 'admin' });
const boss = pageActor({ id: 'overview-boss', name: '虚构老板', permissions: ['business:edit'], role: 'super_admin' });
const unused = () => {
  throw new Error('业务总览的工具不该回外壳调用');
};
const shell: toolKit.ToolShell = { read: unused, prepare: unused, commit: unused, recordCard: unused };

function tool(name: string) {
  const found = overviewForAssistant.tools.find((t) => t.name === name);
  if (!found) throw new Error('没有这个工具：' + name);
  return found;
}
function read(store: Store, name: string, args: unknown, who: Actor | null) {
  const run = tool(name).check(args).read;
  if (!run) throw new Error(name + ' 不是只读工具');
  return run({ store, services: undefined, tools: shell }, who);
}
function withStore(work: (store: Store) => void) {
  const store = new Store(':memory:');
  try {
    work(store);
  } finally {
    store.close();
  }
}
/** 和页面一样改一次客户名字（manualWrite 办完写修改记录） */
function renamedCustomer(store: Store) {
  const c = businessBase(staff, store).customer({ name: '虚构客户原名' });
  manualWrite(store, { entity: 'customers', action: 'update', id: c.id, input: { ...c, name: '虚构客户新名' } }, staff);
  return c;
}

test('两条工具，名字固定；都只读、不能写，各有说明', () => {
  const { tools } = overviewForAssistant;
  assert.deepEqual(tools.map((t) => t.name).sort(), names);
  assert.deepEqual(tools.map((t) => t.risk), names.map(() => 'read'));
  assert.deepEqual(tools.filter((t) => t.commit || t.confirmed || t.offers).map((t) => t.name), []);
  assert.equal(new Set(tools.map((t) => t.description)).size, names.length, '说明不能都一样');
});

test('参数：history.records 按记录或按时间段二选一，overview.get 的月数有上下限、默认不看全部日期', () => {
  assert.throws(() => tool('history.records').check({}), '不说查哪条也不说时间段');
  assert.throws(() => tool('history.records').check({ module: 'customers' }), '按记录查要带 id');
  assert.deepEqual(tool('history.records').check({ module: 'customers', id: 3 }).args, { module: 'customers', id: 3, offset: 0, limit: 20 });
  assert.deepEqual(tool('overview.get').check({}).args, { allDates: false });
  assert.throws(() => tool('overview.get').check({ months: 0 }));
  assert.throws(() => tool('overview.get').check({ start: '2026-13-01' }));
});

test('history.records：按记录给中文的修改历史；按人按时间只给超级管理员', () =>
  withStore((store) => {
    const c = renamedCustomer(store);
    const one = readAs(read(store, 'history.records', { module: 'customers', id: c.id }, staff), {
      修改历史: z.looseObject({ 共: z.number(), 列表: z.array(z.looseObject({ 谁: z.string() })) }),
    });
    assert.equal(one.记录, '客户 ' + c.id);
    assert.equal(one.修改历史.共, 1);
    assert.equal(one.修改历史.列表[0].谁, staff.name);
    assert.match(JSON.stringify(one.修改历史.列表[0]), /虚构客户新名/);
    const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
    const range = { from: today, to: today, person: staff.name };
    assert.throws(() => read(store, 'history.records', range, staff), /超级管理员/);
    assert.equal(readAs(read(store, 'history.records', range, boss), { 共: z.number() }).共, 1);
  }));

test('overview.get：没登录被拒；默认最近两个自然月，带经营概况页的地址；全部日期不能再给日期范围', () =>
  withStore((store) => {
    assert.throws(() => read(store, 'overview.get', {}, null), (e: unknown) => z.looseObject({ status: z.literal(401) }).safeParse(e).success);
    const dashboard = readAs(read(store, 'overview.get', {}, staff), { url: z.string() });
    assert.match(dashboard.url, /dashboard/);
    assert.throws(() => read(store, 'overview.get', { allDates: true, months: 3 }, staff), /全部日期/);
    assert.throws(() => read(store, 'overview.get', { start: '2026-10-02', end: '2026-10-01' }, staff), /开始日期/);
  }));

test('historyRefs：引用到的客户换成名称，查不到的不给', () =>
  withStore((store) => {
    const c = businessBase(staff, store).customer({ name: '虚构客户甲' });
    const refs = overviewForAssistant.historyRefs(store, [{ after: { customerId: c.id } }, { after: { customerId: 9999 } }]);
    const named = Object.values(refs).flatMap((table) => Object.entries(table ?? {}));
    assert.deepEqual(named.map(([id, v]) => [id, v.name]), [[String(c.id), '虚构客户甲']]);
  }));

test('recordContext：一条记录的关联（客户下的订单）和最近修改；不认识的种类报错，没登录被拒', () =>
  withStore((store) => {
    const base = businessBase(staff, store);
    const c = renamedCustomer(store);
    const order = base.order(c, [base.line(base.product({ name: '虚构关联纸箱' }), 10)]);
    const context = readAs(overviewForAssistant.recordContext(store, 'customers', c.id, staff), {
      module: z.literal('customers'),
      id: z.number(),
      history: z.array(z.unknown()),
    });
    assert.equal(context.id, c.id);
    assert.equal(context.history.length > 0, true, '带最近修改');
    assert.match(JSON.stringify(context), new RegExp(order.number), '带客户下的订单');
    assert.throws(() => overviewForAssistant.recordContext(store, '虚构种类', c.id, staff));
    assert.throws(() => overviewForAssistant.recordContext(store, 'customers', c.id, null), (e: unknown) => z.looseObject({ status: z.literal(401) }).safeParse(e).success);
  }));
