import type { DatabaseSync } from 'node:sqlite';

/** 第 25 步建表原文。结构再变时保留这份给升级步骤。 */
export const customerSitesV25 = `
CREATE TABLE customer_sites(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  name TEXT NOT NULL CHECK(length(trim(name))>0),
  contact TEXT NOT NULL,
  phone TEXT NOT NULL,
  address TEXT NOT NULL,
  is_default INTEGER NOT NULL DEFAULT 0 CHECK(is_default IN (0,1)),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;
CREATE INDEX customer_sites_customer ON customer_sites(customer_id);
CREATE UNIQUE INDEX customer_sites_default ON customer_sites(customer_id) WHERE is_default=1;
`;

/*
 * v25 的片段。名字、上限都写成字面量：升级结果固定在这一步，不随程序以后改常量、改上限而变。
 * 空白清单就是 JS trim() 认的那一套（半角、全角、制表、换行和别的 Unicode 空白），SQLite 默认的 trim 只去半角空格。
 */
const v25Blank = 'char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279)';
const v25Trim = (sql: string) => `trim(${sql},${v25Blank})`;
/** 客户还在、三项去 Unicode 空白后不全空且不超各自的 JS 字符长度。表情占两个字符。 */
const v25Pending = `upto(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM upto WHERE i<300),
  drafts AS (
    SELECT d.id, c.id AS customer_id, trim(coalesce(json_extract(d.document,'$.address'),''),char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279)) AS address, trim(coalesce(json_extract(d.document,'$.contact'),''),char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279)) AS contact,
      trim(coalesce(json_extract(d.document,'$.phone'),''),char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279)) AS phone
    FROM pending_delivery_site_source d JOIN customers c ON c.id=json_extract(d.document,'$.customerId')
  ),
  pending AS (
    SELECT * FROM drafts WHERE address||contact||phone<>''
      AND (instr(address,char(0))=0 AND length(address)+(
  SELECT count(*) FROM upto WHERE i<=length(address) AND unicode(substr(address,i,1))>65535)<=300) AND (instr(contact,char(0))=0 AND length(contact)+(
  SELECT count(*) FROM upto WHERE i<=length(contact) AND unicode(substr(contact,i,1))>65535)<=60) AND (instr(phone,char(0))=0 AND length(phone)+(
  SELECT count(*) FROM upto WHERE i<=length(phone) AND unicode(substr(phone,i,1))>65535)<=50)
  )`;
/** 这家客户名下三项逐字相同的厂区（同一客户这样的厂区至多一个） */
const v25SameSite = 's.customer_id=p.customer_id AND s.address=p.address AND s.contact=p.contact AND s.phone=p.phone';

/**
 * v25：建厂区表，按客户档案回填默认厂区，再给 0.9.5 留下的待送货单挂上厂区（以后照常保存，收货信息不变）。
 * - 档案三项去首尾空白后不全空的，回填“默认厂区”，时间取档案的。
 * - 待送货单三项和档案一样的，挂默认厂区；不一样的，同一客户三项相同的几张补建一个厂区：客户一个厂区都没有时，
 *   编号最小那组叫“默认厂区”并当默认，别的叫“送货单 <组里编号最小那张的单号> 的地址”；时间取那张单的建单时间。
 *   单号唯一、不带空白，补建的名字互相不重，也不和“默认厂区”重（照 looseKey 比也一样）。
 * - 三项全空的、超出厂区录入上限的、客户已不在的待送货单，和已出库、已取消、已撤销的单据一字不动。
 * - 只往单据内容末尾加 siteId、siteName，版本号、更新时间和别的内容不变，不写审计。
 * 每张单的结果只看它自己的三项和厂区表，求值顺序不影响结果。
 */
export function addCustomerSites(db: DatabaseSync) {
  db.exec(customerSitesV25);
  db.exec(`INSERT INTO customer_sites(customer_id,name,contact,phone,address,is_default,created_at,updated_at)
    SELECT id,'默认厂区',${v25Trim('contact')},${v25Trim('phone')},${v25Trim('address')},1,created_at,updated_at
    FROM customers WHERE ${v25Trim('address||contact||phone')}<>'' ORDER BY id;`);
  db.exec(`WITH RECURSIVE ${v25Pending},
    groups AS (
      SELECT customer_id, address, contact, phone, MIN(id) AS first_id FROM pending p
      WHERE NOT EXISTS(SELECT 1 FROM customer_sites s WHERE ${v25SameSite})
      GROUP BY customer_id, address, contact, phone
    ),
    placed AS (
      SELECT g.*, d.number, d.created_at,
        NOT EXISTS(SELECT 1 FROM customer_sites s WHERE s.customer_id=g.customer_id)
          AND g.first_id=MIN(g.first_id) OVER (PARTITION BY g.customer_id) AS is_default
      FROM groups g JOIN pending_delivery_site_source d ON d.id=g.first_id
    )
    INSERT INTO customer_sites(customer_id,name,contact,phone,address,is_default,created_at,updated_at)
    SELECT customer_id, CASE WHEN is_default THEN '默认厂区' ELSE '送货单 '||number||' 的地址' END,
      contact, phone, address, is_default, created_at, created_at
    FROM placed ORDER BY customer_id, first_id;`);
  db.exec(`CREATE TEMP TABLE pending_delivery_site_links AS WITH RECURSIVE ${v25Pending}
    SELECT p.id, s.id AS site_id, s.name AS site_name
    FROM pending p JOIN customer_sites s ON ${v25SameSite};`);
}
