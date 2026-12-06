// 插座 salesSchemaForFlow：客户产品订单交给单据流转 v25 升级步骤的 addCustomerSites（建厂区表、回填默认厂区、给待送货单补建厂区）。
// 重写客户产品订单时靠这些测试判断插座有没有接对。用只建了要用到的几张表的内存库，虚构数据。
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { salesSchemaForFlow } from '../../schema/index.js';

test('addCustomerSites：档案有联系方式的回填默认厂区；待送货单地址不同的补建厂区，交接表里写上单据挂哪个厂区', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`CREATE TABLE customers(id INTEGER PRIMARY KEY, name TEXT, contact TEXT, phone TEXT, address TEXT, created_at TEXT, updated_at TEXT);
      INSERT INTO customers VALUES(1,'虚构客户甲','虚构联系人','0574-0000','虚构路 1 号','2026-01-01','2026-01-02');
      INSERT INTO customers VALUES(2,'虚构客户乙','','','','2026-01-01','2026-01-01');
      CREATE TEMP TABLE pending_delivery_site_source(id INTEGER, number TEXT, created_at TEXT, document TEXT);`);
    const doc = (customerId: number, address: string) => JSON.stringify({ customerId, address, contact: '虚构联系人', phone: '0574-0000' });
    db.prepare('INSERT INTO pending_delivery_site_source VALUES(?,?,?,?)').run(10, 'SH-虚构-1', '2026-02-01', doc(1, '虚构路 1 号'));
    db.prepare('INSERT INTO pending_delivery_site_source VALUES(?,?,?,?)').run(11, 'SH-虚构-2', '2026-02-02', doc(1, '虚构路 2 号'));
    db.prepare('INSERT INTO pending_delivery_site_source VALUES(?,?,?,?)').run(12, 'SH-虚构-3', '2026-02-03', doc(2, '虚构路 3 号'));
    salesSchemaForFlow.addCustomerSites(db);
    const sites = db.prepare('SELECT id,customer_id AS customerId,name,address,is_default AS isDefault FROM customer_sites ORDER BY id').all();
    assert.deepEqual(sites.map((s) => [s.customerId, s.name, s.address, s.isDefault]), [
      [1, '默认厂区', '虚构路 1 号', 1],
      [1, '送货单 SH-虚构-2 的地址', '虚构路 2 号', 0],
      [2, '默认厂区', '虚构路 3 号', 1],
    ]);
    const links = db.prepare('SELECT id,site_name AS siteName FROM pending_delivery_site_links ORDER BY id').all();
    assert.deepEqual(links.map((l) => [l.id, l.siteName]), [[10, '默认厂区'], [11, '送货单 SH-虚构-2 的地址'], [12, '默认厂区']]);
  } finally {
    db.close();
  }
});
