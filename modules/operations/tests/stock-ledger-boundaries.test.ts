import { rows } from '../../../tests/support/table-rows.js';
// 库存流水的底线（modules/operations/server/ledger/ledger.ts）：写流水时结余不能负、不能超上限、必须是整数；
// 按流水重算结余时逐笔算出前后结余，会变负或超上限的交给调用方报错；重算、核对和“最近几次出库”都按登记先后（seq），
// 不看写入时间（时钟回拨时写入时间会倒着走）。内存库、虚构数据。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store, many } from '../../core/server/index.js';
import { operationsForFlow } from '../server/index.js';
import { MAX_STOCK_UNITS } from '../server/ledger/ledger.js';
import { rawInput, stackActor } from '../../../tests/support/stack-fixture.js';
import { businessBase } from '../../../tests/support/business-base-fixture.js';

/** 写流水、版本号的插座成员（operationsForFlow.ledger） */
const stockLedger = operationsForFlow.ledger;

function setup() {
  const store = new Store(':memory:');
  const item = businessBase(stackActor, store).raw(rawInput);
  const move = (delta: number, before = 0, after = 0) =>
    stockLedger.insertMovement(store, {
      stockId: item.id,
      action: delta < 0 ? 'out' : 'in',
      delta,
      before,
      after,
      sourceKind: 'manual',
      sourceId: null,
      date: '2026-10-27',
      notes: '虚构流水',
      actor: stackActor,
    });
  const balances = () =>
    many(
      store.db,
      rows.stock_movements.pick({ before_units: true, after_units: true }),
      'SELECT before_units,after_units FROM stock_movements WHERE item_id=? ORDER BY seq',
      item.id,
    ).map((m) => [m.before_units, m.after_units]);
  return { store, item, move, balances };
}

test('写流水时结余为负、超过上限或不是整数都拒收，并说清是库存不足或数量超限', () => {
  const { store, move } = setup();
  try {
    for (const after of [-1, MAX_STOCK_UNITS + 1, 1.5])
      assert.throws(() => move(1000, 0, after), /库存不足或数量超限，不能记这笔流水。/, String(after));
    assert.equal(typeof move(MAX_STOCK_UNITS, 0, MAX_STOCK_UNITS), 'string', '正好到上限可以记');
    assert.equal(typeof move(1000, 0, 0), 'string', '不关联采购明细和订单的流水照常记');
  } finally {
    store.close();
  }
});

test('按流水重算结余：逐笔改成前一笔的结余和加上本笔后的结余，对得上的不动', () => {
  const { store, move, balances } = setup();
  try {
    move(100000, 0, 0);
    move(-30000, 5, 5);
    move(20000, 70000, 90000);
    move(-90000, 1, 0);
    stockLedger.rebalanceMovements(store, () => assert.fail('结余不会变负'));
    assert.deepEqual(balances(), [[0, 100000], [100000, 70000], [70000, 90000], [90000, 0]]);
  } finally {
    store.close();
  }
});

test('重算时结余正好到 0 或正好到上限都可以', () => {
  const { store, move, balances } = setup();
  try {
    move(MAX_STOCK_UNITS);
    stockLedger.rebalanceMovements(store, () => assert.fail('正好到上限可以'));
    move(-MAX_STOCK_UNITS);
    stockLedger.rebalanceMovements(store, () => assert.fail('正好到 0 可以'));
    assert.deepEqual(balances(), [[0, MAX_STOCK_UNITS], [MAX_STOCK_UNITS, 0]]);
  } finally {
    store.close();
  }
});

test('重算时结余会变负或超过上限，按库存品名称交给调用方报错', () => {
  for (const deltas of [[10000, -20000], [MAX_STOCK_UNITS, 1]]) {
    const { store, move } = setup();
    try {
      for (const d of deltas) move(d);
      assert.throws(
        () => stockLedger.rebalanceMovements(store, (name) => {
          throw new Error('结余不够：' + name);
        }),
        new RegExp('^Error: 结余不够：' + rawInput.name + '$'),
        deltas.join(','),
      );
    } finally {
      store.close();
    }
  }
});

/** 最后一笔流水的写入时间改得比前面的早：模拟写入时电脑时钟回拨 */
const clockBack = (store: Store) =>
  store.db.prepare("UPDATE stock_movements SET created_at='2000-01-01T00:00:00.000Z' WHERE seq=(SELECT max(seq) FROM stock_movements)").run();

test('写入时时钟回拨：逐笔核对和重算仍按登记先后，不误报、不改结余', () => {
  const { store, move, balances } = setup();
  try {
    move(100000, 0, 100000);
    move(-30000, 100000, 70000);
    clockBack(store);
    assert.deepEqual(operationsForFlow.ledgerMismatches(store.db), []);
    stockLedger.rebalanceMovements(store, () => assert.fail('按登记先后结余不会变负'));
    assert.deepEqual(balances(), [[0, 100000], [100000, 70000]]);
  } finally {
    store.close();
  }
});

test('写入时时钟回拨：最近几次出库的备注仍是后登记的在前', () => {
  const { store, item } = setup();
  try {
    const out = (notes: string, before: number) =>
      stockLedger.insertMovement(store, {
        stockId: item.id, action: 'out', delta: -1000, before, after: before - 1000, sourceKind: 'manual', sourceId: null,
        date: '2026-10-27', notes, actor: stackActor,
      });
    stockLedger.insertMovement(store, {
      stockId: item.id, action: 'in', delta: 5000, before: 0, after: 5000, sourceKind: 'manual', sourceId: null,
      date: '2026-10-27', notes: '', actor: stackActor,
    });
    out('虚构先出', 5000);
    out('虚构后出', 4000);
    clockBack(store);
    assert.deepEqual(operationsForFlow.recentOutboundNotes(store.db, item.id), ['虚构后出', '虚构先出']);
  } finally {
    store.close();
  }
});
