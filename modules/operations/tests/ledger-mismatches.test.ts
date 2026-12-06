// 流水逐笔重算前后结余（modules/operations/server/ledger/ledger-checks.ts 的 ledgerMismatches，系统体检用）：
// 按登记先后（seq）累计，不按日期；几个库存品的流水交错时各算各的；报对不上的笔数、按流水合计、最后一笔记的结余，
// 按名称排。结果和改成整表读一遍以前那句分窗口的 SQL 逐字一致（下面留作对照）。内存库、虚构数据。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { Store, many } from '../../core/server/index.js';
import { operationsForFlow } from '../server/index.js';
import { stackActor } from '../../../tests/support/stack-fixture.js';
import { businessBase } from '../../../tests/support/business-base-fixture.js';
import { shiftMovementBalance } from './stock-changes-fixture.js';

/** 写流水、版本号的插座成员（operationsForFlow.ledger） */
const stockLedger = operationsForFlow.ledger;

/** 改成整表读一遍以前的逐笔重算 SQL：按库存品分窗口、按 seq 排序累计 */
const windowedSql = `WITH r AS (
    SELECT item_id,delta_units,before_units,after_units,SUM(delta_units) OVER w AS running,
      ROW_NUMBER() OVER w AS n,COUNT(*) OVER (PARTITION BY item_id) AS total
    FROM stock_movements WINDOW w AS (PARTITION BY item_id ORDER BY seq))
  SELECT i.name,i.unit,SUM(r.before_units<>r.running-r.delta_units OR r.after_units<>r.running) AS wrong,
    SUM(r.delta_units) AS units,MAX(CASE WHEN r.n=r.total THEN r.after_units END) AS recorded
  FROM r JOIN stock_items i ON i.id=r.item_id GROUP BY r.item_id HAVING wrong>0 ORDER BY i.name,r.item_id`;
const windowedRow = z.object({ name: z.string(), unit: z.string(), wrong: z.number(), units: z.number(), recorded: z.number() });

/**
 * 两个库存品，先建的叫“虚构纸板B”（编号小、名称排后）。流水按登记先后交错记，结余都按登记先后接上；
 * 日期故意倒着填：按日期累计的话前后结余全对不上。返回各笔流水编号（按登记先后）。
 */
function setup() {
  const store = new Store(':memory:');
  const base = businessBase(stackActor, store);
  const b = base.raw({ name: '虚构纸板B' }),
    a = base.raw({ name: '虚构纸板A' });
  const move = (itemId: number, delta: number, before: number, date: string) =>
    stockLedger.insertMovement(store, {
      stockId: itemId, action: delta < 0 ? 'out' : 'in', delta, before, after: before + delta,
      sourceKind: 'manual', sourceId: null, date, notes: '虚构流水', actor: stackActor,
    });
  const ids = [
    move(b.id, 100000, 0, '2026-10-05'),
    move(a.id, 50000, 0, '2026-10-04'),
    move(b.id, -30000, 100000, '2026-10-01'),
    move(a.id, -20000, 50000, '2026-10-02'),
    move(b.id, 10000, 70000, '2026-10-03'),
  ];
  return { store, ids };
}

test('逐笔重算按登记先后累计、几个库存品交错各算各的：结余按登记先后接上的不报，日期倒着也不报', () => {
  const { store } = setup();
  try {
    assert.deepEqual(operationsForFlow.ledgerMismatches(store.db), []);
    assert.deepEqual(many(store.db, windowedRow, windowedSql), []);
  } finally {
    store.close();
  }
});

test('逐笔重算对不上：按名称报对不上的笔数、按流水合计和最后一笔记的结余，和分窗口的 SQL 逐字一致', () => {
  const { store, ids } = setup();
  try {
    shiftMovementBalance(store, ids[1], 2000);
    shiftMovementBalance(store, ids[2], 1000);
    shiftMovementBalance(store, ids[4], 500);
    const found = operationsForFlow.ledgerMismatches(store.db);
    assert.deepEqual(found, [
      { name: '虚构纸板A', unit: '张', wrong: 1, units: 30000, recorded: 30000 },
      { name: '虚构纸板B', unit: '张', wrong: 2, units: 80000, recorded: 80500 },
    ]);
    assert.deepEqual(found, many(store.db, windowedRow, windowedSql));
  } finally {
    store.close();
  }
});
