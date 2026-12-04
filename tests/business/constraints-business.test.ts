// 销售与跨模块关联的表（客户、产品/成品库存、唛头）：数据库约束真的拦得住不合规则的值。
// 枚举列的取值由 schema-constraints 的枚举比对守着，纯单模块表约束已按表主人拆到各模块 tests/table-constraints.test.ts；
// 本文件同时由 stryker.config.mjs 的 core 组点名，守住 RAW_UNIT / FINISHED_UNIT 等单位约束。
// 每条测试一个空业务库，写完核对外键都对得上。
import assert from 'node:assert/strict';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { test } from 'node:test';
import { Store } from '../../modules/core/server/index.js';
import { FINISHED_UNIT, RAW_UNIT } from '../../modules/core/shared/index.js';
import { accepts, rejects, sha } from '../support/schema-fixture.js';

const now = '2026-11-12T00:00:00.000Z';

/** 在一个空业务库里做完 work，再核对外键都对得上 */
function withBusinessDb(work: (db: DatabaseSync) => void) {
  const store = new Store(':memory:');
  try {
    work(store.db);
    assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally {
    store.close();
  }
}
/** 插一行，返回它的编号 */
const insertId = (db: DatabaseSync, sql: string, ...params: SQLInputValue[]) => Number(db.prepare(sql).run(...params).lastInsertRowid);
const newProduct = (db: DatabaseSync, name: string) => insertId(db, 'INSERT INTO products(name,created_at,updated_at) VALUES(?,?,?)', name, now, now);
const stockItem = 'INSERT INTO stock_items(name,kind,unit,product_id,raw_key,created_at,updated_at,document) VALUES(?,?,?,?,?,?,?,?)';
const newRawItem = (db: DatabaseSync) => insertId(db, stockItem, '虚构纸板', 'raw', RAW_UNIT, null, '键一', now, now, '{}');

test('客户：名称不能是空白；版本号从 1 起；STRICT 拦类型不符', () => {
  withBusinessDb((db) => {
    const customer = insertId(db, "INSERT INTO customers(name,contact,phone,address,notes,created_at,updated_at) VALUES('虚构客户','','','','',?,?)", now, now);
    rejects(db, "UPDATE customers SET name='   ' WHERE id=?", [customer]);
    rejects(db, 'UPDATE customers SET version=0 WHERE id=?', [customer]);
    rejects(db, "UPDATE customers SET version='abc' WHERE id=?", [customer], /cannot store TEXT value in INTEGER column/);
    rejects(db, 'UPDATE customers SET version=1.5 WHERE id=?', [customer], /cannot store REAL value in INTEGER column/);
  });
});

// 原材料只有张、成品只有只；成品一定关联产品、原材料不关联；一个产品只有一个成品库存；
// 原材料存查重键（raw_key），同一个键只能有一个；document 是 JSON 对象
test('库存品与产品关联：单位跟着种类走，成品关联产品、原材料存查重键，各自不重复，内容是 JSON 对象', () => {
  withBusinessDb((db) => {
    const product = newProduct(db, '虚构纸箱'),
      spare = newProduct(db, '虚构纸箱二');
    const raw = newRawItem(db);
    const finished = insertId(db, stockItem, '虚构成品', 'finished', FINISHED_UNIT, product, null, now, now, '{}');
    for (const [kind, unit] of [['raw', '只'], ['raw', '平方米'], ['finished', '张'], ['finished', '个'], ['finished', '箱'], ['raw', '']])
      rejects(db, stockItem, ['虚构库存品', kind, unit, kind === 'finished' ? spare : null, kind === 'finished' ? null : '键二', now, now, '{}']);
    rejects(db, "UPDATE stock_items SET kind='finished' WHERE id=?", [raw]);
    rejects(db, "UPDATE stock_items SET unit='箱' WHERE id=?", [finished]);
    // 成品一定关联产品，原材料不关联；成品不存查重键，原材料一定存
    rejects(db, stockItem, ['虚构成品二', 'finished', FINISHED_UNIT, null, null, now, now, '{}']);
    rejects(db, stockItem, ['虚构纸板二', 'raw', RAW_UNIT, spare, '键二', now, now, '{}']);
    rejects(db, stockItem, ['虚构纸板二', 'raw', RAW_UNIT, null, null, now, now, '{}']);
    rejects(db, stockItem, ['虚构纸板二', 'raw', RAW_UNIT, null, '', now, now, '{}']);
    rejects(db, stockItem, ['虚构成品二', 'finished', FINISHED_UNIT, spare, '键二', now, now, '{}']);
    rejects(db, "UPDATE stock_items SET kind='finished',unit='只' WHERE id=?", [raw]);
    rejects(db, 'UPDATE stock_items SET product_id=NULL WHERE id=?', [finished]);
    rejects(db, 'UPDATE stock_items SET product_id=? WHERE id=?', [spare, raw]);
    // 种类、单位、产品、查重键一起改才对得上（从没用过的库存品改种类）
    accepts(db, "UPDATE stock_items SET kind='finished',unit='只',product_id=?,raw_key=NULL WHERE id=?", [spare, raw]);
    accepts(db, "UPDATE stock_items SET kind='raw',unit='张',product_id=NULL,raw_key='键一' WHERE id=?", [raw]);
    // 一个产品只有一个成品库存；同一个查重键的原材料只有一个（归档只是另一张表里的标记，一样拦）
    rejects(db, stockItem, ['虚构成品二', 'finished', FINISHED_UNIT, product, null, now, now, '{}'], /UNIQUE constraint failed/);
    const third = insertId(db, stockItem, '虚构成品三', 'finished', FINISHED_UNIT, spare, null, now, now, '{}');
    rejects(db, 'UPDATE stock_items SET product_id=? WHERE id=?', [product, third], /UNIQUE constraint failed/);
    rejects(db, stockItem, ['名字不同也不行', 'raw', RAW_UNIT, null, '键一', now, now, '{}'], /UNIQUE constraint failed/);
    accepts(db, stockItem, ['虚构纸板二', 'raw', RAW_UNIT, null, '键二', now, now, '{}']);
    rejects(db, stockItem, ['  ', 'raw', RAW_UNIT, null, '键三', now, now, '{}']);
    rejects(db, stockItem, ['虚构纸板三', 'raw', RAW_UNIT, null, '键三', now, now, '[]']);
    rejects(db, stockItem, ['虚构纸板三', 'raw', RAW_UNIT, null, '键三', now, now, '{bad']);
  });
});

test('唛头：文件大小对得上且内容非空，页码不为负', () => {
  withBusinessDb((db) => {
    const bytes = new Uint8Array([1, 2, 3]);
    accepts(db, 'INSERT INTO mark_files(sha256,size,mime,file_name,content) VALUES(?,?,?,?,?)', [sha('d'), 3, 'image/png', '虚构.png', bytes]);
    rejects(db, 'INSERT INTO mark_files(sha256,size,mime,file_name,content) VALUES(?,?,?,?,?)', [sha('e'), 0, 'image/png', '虚构.png', new Uint8Array()]);
    rejects(db, 'INSERT INTO mark_files(sha256,size,mime,file_name,content) VALUES(?,?,?,?,?)', [sha('e'), 5, 'image/png', '虚构.png', bytes]);
    const product = newProduct(db, '虚构纸箱');
    const mark = 'INSERT INTO product_marks(product_id,file_sha256,page,source_kind,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?)';
    accepts(db, mark, [product, sha('d'), 0, 'manual', 'x', now, now]);
    rejects(db, mark, [product, sha('d'), -1, 'manual', 'x', now, now]);
  });
});
