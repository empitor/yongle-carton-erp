// 插座 operationsForAssistant 的轻量只读：确认卡片的数据版本（名称、单号、库存结余经 cards 里库存品的 versions）、流水的范围、体检里读不出来的记录和负库存。
// 重写采购库存时靠这些测试判断插座有没有接对。全部是虚构数据，只用内存库。
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { operationsForAssistant } from '../../server/index.js';
import { actor } from '../../../../tests/support/actor-fixture.js';
import { businessBase, standardRecords } from '../../../../tests/support/business-base-fixture.js';
import { z } from 'zod';
import { cardOf } from './operations-for-assistant-run.js';

/** 库存品的版本号带结余（插座 cards 里库存品的 versions） */
const balances = z.array(z.looseObject({ id: z.number(), balance: z.number() }));

function fixture() {
  const base = businessBase(actor);
  return { base, store: base.store, ...standardRecords(base) };
}

test('名称和版本：供应商、库存品、客户、产品按编号排，带归档标记', () => {
  const f = fixture();
  try {
    f.store.markArchived('suppliers', f.supplier.id, actor.id);
    assert.deepEqual(operationsForAssistant.namedVersions(f.store, 'suppliers'), [{ id: f.supplier.id, version: f.supplier.version, name: f.supplier.name, archived: 1 }]);
    assert.deepEqual(operationsForAssistant.namedVersions(f.store, 'stock_items').map((r) => r.id), [f.raw.id, f.finished.id]);
    assert.deepEqual(operationsForAssistant.namedVersions(f.store, 'customers').map((r) => [r.id, r.archived]), [[f.customer.id, 0]]);
  } finally {
    f.store.close();
  }
});

test('单号和版本：订单、采购单', () => {
  const f = fixture();
  try {
    const order = f.base.order(f.customer, [f.base.line(f.product, 10)]);
    assert.deepEqual(operationsForAssistant.numberedVersions(f.store, 'orders').map((r) => [r.id, r.number]), [[order.id, order.number]]);
    assert.deepEqual(operationsForAssistant.numberedVersions(f.store, 'purchases'), []);
  } finally {
    f.store.close();
  }
});

test('库存品版本带结余，可按种类；流水的范围是库存品和日期', () => {
  const f = fixture();
  try {
    const moved = f.base.stockIn(f.raw, { quantity: '5', date: '2026-10-20' });
    const stock = (kind?: string) => balances.parse(cardOf('stock_items').versions?.(f.store, kind));
    assert.deepEqual(stock('raw').map((r) => [r.id, r.balance]), [[f.raw.id, 5000]]);
    assert.equal(stock().length, 2);
    assert.deepEqual(operationsForAssistant.movementScope(f.store, moved.movementId), { itemId: f.raw.id, start: '2026-10-20', end: '2026-10-20' });
    assert.equal(operationsForAssistant.movementScope(f.store, '虚构没有的流水'), undefined);
  } finally {
    f.store.close();
  }
});

test('读不出来的记录：干净的库里一条都没有', () => {
  const f = fixture();
  try {
    assert.deepEqual(operationsForAssistant.unreadableRecords(f.store), []);
  } finally {
    f.store.close();
  }
});

test('负库存：流水合计为负的库存品给名称、单位、余额（千分之一的单位），最多 limit 个', () => {
  const f = fixture();
  try {
    assert.deepEqual(operationsForAssistant.negativeStock(f.store, 5), []);
    // 系统维护留下的坏流水（界面记不出负库存，直接写进内存库）
    const insert = 'INSERT INTO stock_movements(id,item_id,action,delta_units,before_units,after_units,source_kind,date,notes,actor_id,actor_name,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)';
    for (const item of [f.raw, f.finished])
      f.store.db.prepare(insert).run(randomUUID(), item.id, 'out', -3000, 3000, 0, 'database-maintenance', '2026-10-20', '虚构坏流水', actor.id, actor.name, '2026-10-20T00:00:00Z');
    assert.deepEqual(operationsForAssistant.negativeStock(f.store, 1), [{ name: f.raw.name, unit: '张', units: -3000 }]);
    assert.equal(operationsForAssistant.negativeStock(f.store, 5).length, 2);
  } finally {
    f.store.close();
  }
});
