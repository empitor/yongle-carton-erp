// 归档标记（record_lifecycle）和永久删除墓碑（permanent_record_deletions）的记录种类不在建表里写死（升级第 22 步去掉了枚举），
// 由各模块登记（modules/core/server/records/kinds/record-kinds.ts）：登记齐了现在能归档的十种，写入前核对，没登记的报错、不落库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
// 加载登记记录种类的三个业务模块
import '../../sales/server/index.js';
import '../../operations/server/index.js';
import '../../flow/server/index.js';
import { AppError, Store, count, deletedRecords, registerRecordKinds } from '../server/index.js';
import { assertRecordKind } from '../server/records/kinds/record-kinds.js';
import { recordEntities } from '../../operations/shared/index.js';
import { flowKinds } from '../../flow/shared/index.js';
import { actor } from '../../../tests/support/actor-fixture.js';

const unknown = '虚构的记录种类';

test('各模块加载后，客户、产品、订单、供应商、采购单、库存品和四种单据都登记成了能归档、能留墓碑的记录种类', () => {
  for (const kind of [...recordEntities, ...flowKinds.map((k) => 'flow_' + k)]) assert.doesNotThrow(() => assertRecordKind(kind), kind);
  assert.throws(() => assertRecordKind(unknown), (e) => e instanceof AppError && e.status === 500 && /不是登记过的记录种类/.test(e.message));
});

test('没登记的记录种类：归档标记和墓碑都写不进去，库里不留', () => {
  const store = new Store(':memory:');
  try {
    assert.throws(() => store.markArchived(unknown, 1, actor.id), /不是登记过的记录种类/);
    assert.throws(() => deletedRecords.remember(store, actor, unknown, { id: 1, name: '虚构' }), /不是登记过的记录种类/);
    assert.equal(count(store.db, 'SELECT COUNT(*) FROM record_lifecycle'), 0);
    assert.equal(count(store.db, 'SELECT COUNT(*) FROM permanent_record_deletions'), 0);
    store.markArchived('flow_delivery', 1, actor.id);
    deletedRecords.remember(store, actor, 'suppliers', { id: 2, name: '虚构供应商' });
    assert.equal(count(store.db, 'SELECT COUNT(*) FROM record_lifecycle'), 1);
    assert.equal(count(store.db, 'SELECT COUNT(*) FROM permanent_record_deletions'), 1);
  } finally {
    store.close();
  }
});

test('墓碑按一批编号一次查：只回这一种记录里永久删除了的，别的种类同编号的不算，空的一批不查', () => {
  const store = new Store(':memory:');
  try {
    deletedRecords.remember(store, actor, 'orders', { id: 3, number: 'ZX-虚构-3' });
    deletedRecords.remember(store, actor, 'suppliers', { id: 5, name: '虚构供应商' });
    assert.deepEqual([...deletedRecords.among(store.db, 'orders', [3, 5, 7])], [3]);
    assert.deepEqual([...deletedRecords.among(store.db, 'orders', [])], []);
  } finally {
    store.close();
  }
});

test('同一种记录只能由一个模块登记：别的模块再登记报错', () => {
  assert.throws(() => registerRecordKinds('业务总览', ['customers']), /已由客户产品订单登记/);
  assert.throws(() => registerRecordKinds('删除归档', ['flow_task']), /已由单据流转登记/);
  assert.doesNotThrow(() => registerRecordKinds('采购库存', ['suppliers']), '同一个模块重复登记自己的不报错');
});
