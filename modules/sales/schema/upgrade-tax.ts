import type { DatabaseSync } from 'node:sqlite';
import { registries, schemaTools } from '../../core/server/index.js';

const { migrateStoredRequestResults } = schemaTools;

/**
 * v24 的历史写法转换固定在这一步：税率照 readTaxRate 认，含税口径照录入的认法先去掉首尾空白再认（taxModeSchema 先 trim）；
 * 和程序认法一致由升级样例测试核对（modules/core/tests/upgrade-step-samples.test.ts）。
 */
const v24Rate = `(
        WITH raw(value) AS (SELECT replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(tax_rate,char(9),''),char(10),''),char(11),''),char(12),''),char(13),'')
          ,char(32),''),char(160),''),char(5760),''),char(8192),''),char(8193),'')
          ,char(8194),''),char(8195),''),char(8196),''),char(8197),''),char(8198),'')
          ,char(8199),''),char(8200),''),char(8201),''),char(8202),''),char(8232),'')
          ,char(8233),''),char(8239),''),char(8287),''),char(12288),''),char(65279),'')
          ,'０','0'),'１','1'),'２','2'),'３','3'),'４','4')
          ,'５','5'),'６','6'),'７','7'),'８','8'),'９','9')
          ,'％','%'),'．','.') WHERE instr(tax_rate,char(0))=0),
        split(digits,percent) AS (
          SELECT CASE WHEN substr(value,-1)='%' THEN substr(value,1,length(value)-1) ELSE value END,
            substr(value,-1)='%' FROM raw
        ),
        decimal_parts AS (SELECT digits,percent,instr(digits,'.') AS point FROM split),
        parsed AS (
          SELECT CAST(digits AS INTEGER) AS whole, percent,
            CASE WHEN point=0 THEN 0 ELSE CAST(substr(substr(digits,point+1)||'00',1,2) AS INTEGER) END AS fraction
          FROM decimal_parts
          WHERE digits GLOB '[0-9]*' AND digits NOT GLOB '*[^0-9.]*'
            AND (point=0 OR (length(digits)-point BETWEEN 1 AND 2 AND instr(substr(digits,point+1),'.')=0))
        )
        SELECT whole*100+fraction FROM parsed
        WHERE whole<=100 AND whole*100+fraction<=10000 AND (whole>0 OR fraction=0 OR percent)
      )`;
const v24ModeText = `trim(tax_mode,char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279))`;
const v24Mode = `CASE WHEN ${v24ModeText}='不含税' THEN '未税'
  WHEN ${v24ModeText} IN ('含税','未税','未明确') THEN ${v24ModeText} END`;
// 认不出的口径逐字接在税率原话后面，另起一行加“口径：”（modules/core/shared/tax-rate.ts 从这一行读到末尾，送货快照照抄它）
const v24Text = `NULLIF(concat_ws(char(10),NULLIF(tax_rate,''),CASE
  WHEN ${v24ModeText}<>'' AND (${v24Mode}) IS NULL
  THEN '口径：'||tax_mode END),'')`;

/** 状态操作重试仍要返回当时的订单结果，所以原结果只换税费字段的形状，保留请求摘要和其余快照。 */
function migrateOrderStatusResults(db: DatabaseSync) {
  const patch = (source: string) => `(SELECT json_patch(${source},json_object(
    'taxRate',${v24Rate}/100.0,'taxMode',${v24Mode},'taxText',${v24Text}))
    FROM (SELECT json_extract(${source},'$.taxRate') AS tax_rate, json_extract(${source},'$.taxMode') AS tax_mode))`;
  migrateStoredRequestResults(db, 'order-status', () => db.exec(`UPDATE stored_request_results
    SET result=json_set(${patch('result')},'$.lines',(
      SELECT json_group_array(json(${patch('item.value')}) ORDER BY item.key)
      FROM json_each(result,'$.lines') AS item
    ));`));
}

function rebuildOrderTax(db: DatabaseSync) {
  db.exec(`ALTER TABLE orders ADD COLUMN tax_rate_bp INTEGER;
    ALTER TABLE orders ADD COLUMN tax_text TEXT;
    UPDATE orders SET tax_rate_bp=${v24Rate}, tax_mode=${v24Mode}, tax_text=${v24Text};`);
  db.exec(`CREATE TABLE orders_rebuilt(id INTEGER PRIMARY KEY AUTOINCREMENT,
      number TEXT NOT NULL UNIQUE,
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      customer_name TEXT NOT NULL,
      order_date TEXT NOT NULL CHECK(order_date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND date(order_date) IS order_date),
      delivery_date TEXT NOT NULL CHECK(delivery_date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND date(delivery_date) IS delivery_date),
      status TEXT NOT NULL CHECK(status IN ('待确认','已确认','生产中','待发货','已发货','已取消')),
      total_cents INTEGER NOT NULL CHECK(total_cents>=0),
      currency TEXT NOT NULL DEFAULT 'CNY' CHECK(currency='CNY'),
      rounding_policy TEXT CHECK(rounding_policy IS NULL OR rounding_policy IN ('exact-cents','half-up-cent')),
      tax_rate_bp INTEGER CHECK(tax_rate_bp IS NULL OR tax_rate_bp BETWEEN 0 AND 10000),
      tax_mode TEXT CHECK(tax_mode IS NULL OR tax_mode IN ('含税','未税','未明确')),
      tax_text TEXT,
      external_purchase_order TEXT,
      supplier_name TEXT,
      version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      notes TEXT NOT NULL,
      cost_estimate TEXT CHECK(cost_estimate IS NULL OR (json_valid(cost_estimate) AND json_type(cost_estimate)='object')),
      terms TEXT) STRICT;
    INSERT INTO orders_rebuilt(rowid,id,number,customer_id,customer_name,order_date,delivery_date,status,total_cents,currency,rounding_policy,tax_rate_bp,tax_mode,tax_text,external_purchase_order,supplier_name,version,created_at,updated_at,notes,cost_estimate,terms) SELECT rowid,id,number,customer_id,customer_name,order_date,delivery_date,status,total_cents,currency,rounding_policy,tax_rate_bp,tax_mode,tax_text,external_purchase_order,supplier_name,version,created_at,updated_at,notes,cost_estimate,terms FROM orders;
    DROP TABLE orders;
    ALTER TABLE orders_rebuilt RENAME TO orders;`);
  db.exec(`ALTER TABLE order_lines ADD COLUMN tax_rate_bp INTEGER;
    ALTER TABLE order_lines ADD COLUMN tax_text TEXT;
    UPDATE order_lines SET tax_rate_bp=${v24Rate}, tax_mode=${v24Mode}, tax_text=${v24Text};`);
  db.exec(`CREATE TABLE order_lines_rebuilt(id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES orders(id),
      product_id INTEGER NOT NULL REFERENCES products(id),
      quantity INTEGER NOT NULL CHECK(quantity>0),
      unit TEXT NOT NULL DEFAULT '只' CHECK(unit='只'),
      unit_price_e4 INTEGER NOT NULL CHECK(unit_price_e4>=0),
      unit_price_cents INTEGER GENERATED ALWAYS AS ((unit_price_e4+50)/100) VIRTUAL,
      delivery_date TEXT CHECK(delivery_date IS NULL OR (delivery_date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND date(delivery_date) IS delivery_date)),
      tax_rate_bp INTEGER CHECK(tax_rate_bp IS NULL OR tax_rate_bp BETWEEN 0 AND 10000),
      tax_mode TEXT CHECK(tax_mode IS NULL OR tax_mode IN ('含税','未税','未明确')),
      tax_text TEXT,
      customer_product_code TEXT,
      product_name TEXT NOT NULL,
      specification TEXT NOT NULL,
      notes TEXT) STRICT;
    INSERT INTO order_lines_rebuilt(rowid,id,order_id,product_id,quantity,unit,unit_price_e4,delivery_date,tax_rate_bp,tax_mode,tax_text,customer_product_code,product_name,specification,notes) SELECT rowid,id,order_id,product_id,quantity,unit,unit_price_e4,delivery_date,tax_rate_bp,tax_mode,tax_text,customer_product_code,product_name,specification,notes FROM order_lines;
    DROP TABLE order_lines;
    ALTER TABLE order_lines_rebuilt RENAME TO order_lines;`);
  db.exec(`CREATE INDEX orders_filter ON orders(customer_id,order_date,status);
    CREATE INDEX order_lines_order ON order_lines(order_id);
    CREATE INDEX order_lines_product ON order_lines(product_id);`);
  migrateOrderStatusResults(db);
}

registries.schemaDefinitions.register('客户产品订单', { steps: [
  {
    version: 24,
    name: '订单和明细的税率改存万分比、含税口径和原话',
    up: rebuildOrderTax,
  }
] });
