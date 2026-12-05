// 连接上的改动记号（modules/core/server/storage/change-trail.ts）：表主人登记的临时触发器装在连接上，每次增删改记下“键 → 递增号”，
// since 交出游标以后改过的键；回滚了照样记着（只会多记）；没装上的连接、没装上的记号答 null。
// 虚构的表和记号直接装（installTrail），不往全局登记里加；业务库连接装上各模块登记的另有一条。虚构数据，只用内存库。
import '../../flow/server/index.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Store, registries } from '../server/index.js';
import { installTrail } from '../server/storage/change-trail.js';

const trail = registries.changeTrail;
/** 虚构表 fictional_rows 的记号 fictional：增删改都记编号，改编号的改前、改后都记 */
const fictional = {
  trails: ['fictional'],
  install(db: DatabaseSync) {
    db.exec(`
      CREATE TEMP TRIGGER trail_fictional_rows_I AFTER INSERT ON main.fictional_rows
      BEGIN SELECT change_trail('fictional',NEW.id); END;
      CREATE TEMP TRIGGER trail_fictional_rows_U AFTER UPDATE ON main.fictional_rows
      BEGIN SELECT change_trail('fictional',OLD.id); SELECT change_trail('fictional',NEW.id); END;
      CREATE TEMP TRIGGER trail_fictional_rows_D AFTER DELETE ON main.fictional_rows
      BEGIN SELECT change_trail('fictional',OLD.id); END;
    `);
  },
};
function setup() {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE fictional_rows(id INTEGER PRIMARY KEY, name TEXT NOT NULL)');
  const write = (sql: string, ...args: (string | number)[]) => db.prepare(sql).run(...args);
  return { db, write };
}
const sorted = (keys: string[] | null) => (keys ? [...keys].sort() : keys);
const cursorOf = (db: DatabaseSync) => {
  const cursor = trail.cursor(db);
  assert.equal(typeof cursor, 'number', '这条连接装上了记号');
  return cursor ?? 0;
};

test('装上以后增删改都记键：since 交出游标以后改过的键（去重），游标在递增', () => {
  const { db, write } = setup();
  installTrail(db, [fictional]);
  const start = cursorOf(db);
  assert.deepEqual(trail.since(db, 'fictional', start), []);
  write("INSERT INTO fictional_rows(id,name) VALUES(1,'甲'),(2,'乙')");
  const afterInsert = cursorOf(db);
  assert.ok(afterInsert > start);
  assert.deepEqual(sorted(trail.since(db, 'fictional', start)), ['1', '2']);
  write("UPDATE fictional_rows SET name='乙二' WHERE id=2");
  write('UPDATE fictional_rows SET id=3 WHERE id=2');
  assert.deepEqual(sorted(trail.since(db, 'fictional', afterInsert)), ['2', '3'], '改编号的改前、改后都记');
  const afterUpdate = cursorOf(db);
  write('DELETE FROM fictional_rows');
  assert.deepEqual(sorted(trail.since(db, 'fictional', afterUpdate)), ['1', '3'], '整表删除逐行记');
  assert.deepEqual(sorted(trail.since(db, 'fictional', start)), ['1', '2', '3']);
  assert.deepEqual(trail.since(db, 'fictional', cursorOf(db)), []);
});

test('回滚了的改动照样记着（只会多记）：事务、保存点都一样', () => {
  const { db, write } = setup();
  installTrail(db, [fictional]);
  write("INSERT INTO fictional_rows(id,name) VALUES(1,'甲')");
  const before = cursorOf(db);
  db.exec('BEGIN');
  write("UPDATE fictional_rows SET name='乙' WHERE id=1");
  write("INSERT INTO fictional_rows(id,name) VALUES(2,'丙')");
  db.exec('ROLLBACK');
  assert.deepEqual(sorted(trail.since(db, 'fictional', before)), ['1', '2']);
  const after = cursorOf(db);
  db.exec('SAVEPOINT fictional');
  write("UPDATE fictional_rows SET name='丁' WHERE id=1");
  db.exec('ROLLBACK TO fictional; RELEASE fictional');
  assert.deepEqual(trail.since(db, 'fictional', after), ['1']);
});

test('没装上答 null：没装的连接、这条连接没装的记号；触发器写了没装上的记号直接报错', () => {
  const { db, write } = setup();
  const plain = new DatabaseSync(':memory:');
  assert.equal(trail.cursor(plain), null);
  assert.equal(trail.since(plain, 'fictional', 0), null);
  installTrail(db, [fictional]);
  assert.equal(trail.since(db, 'later', 0), null, '这条连接没装的记号答不上');
  const unlisted = {
    trails: ['later'],
    install(target: DatabaseSync) {
      target.exec(`CREATE TEMP TRIGGER trail_later AFTER INSERT ON main.fictional_rows BEGIN SELECT change_trail('unlisted',NEW.id); END;`);
    },
  };
  const other = setup();
  installTrail(other.db, [fictional, unlisted]);
  assert.throws(() => other.write("INSERT INTO fictional_rows(id,name) VALUES(1,'甲')"), /unlisted/);
  write("INSERT INTO fictional_rows(id,name) VALUES(1,'甲')");
  assert.deepEqual(trail.since(db, 'fictional', 0), ['1'], '各连接各记各的');
});

test('记得多了会合并：反复改同几个键几千次，任何游标往后交出的键都和逐次记的一样', () => {
  const { db, write } = setup();
  installTrail(db, [fictional]);
  write("INSERT INTO fictional_rows(id,name) VALUES(1,'甲'),(2,'乙'),(3,'丙'),(4,'丁')");
  const history: { cursor: number; key: string }[] = [];
  for (let i = 0; i < 3000; i++) {
    const id = ((i * 7) % 4) + 1;
    write('UPDATE fictional_rows SET name=? WHERE id=?', '虚构' + i, id);
    history.push({ cursor: cursorOf(db), key: String(id) });
  }
  for (const at of [0, 10, 1500, 2990, 2999]) {
    const cursor = history[at].cursor;
    const expected = [...new Set(history.filter((h) => h.cursor > cursor).map((h) => h.key))].sort();
    assert.deepEqual(sorted(trail.since(db, 'fictional', cursor)), expected, '游标在第 ' + at + ' 次之后');
  }
});

test('同一个模块、同一个记号只能登记一次（登记前就拦下，不留半份）', () => {
  assert.throws(() => trail.register('单据流转', { trails: ['fictional_other'], install() {} }), /单据流转/);
  assert.throws(() => trail.register('业务总览', { trails: ['flow_documents'], install() {} }), /flow_documents/);
});

test('业务库连接打开时就装上各模块登记的记号：单据改了记单据编号', () => {
  const store = new Store(':memory:');
  try {
    const start = cursorOf(store.db);
    assert.deepEqual(trail.since(store.db, 'flow_documents', start), []);
  } finally {
    store.close();
  }
});
