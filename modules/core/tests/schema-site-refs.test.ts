// 第 26 步的磁盘库验收：真实升级、再次打开、失败事务与升级前快照。
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import {
  describeSchema, openBusinessDatabase, SCHEMA_LATEST, upgradeSchema, upgradeSteps,
} from '../schema/index.js';
import sample from '../../../tests/fixtures/upgrade-samples/v26.json' with { type: 'json' };
import { accepts, baselineDatabase, quiet, rejects, rowsOf, versions, workspace } from '../../../tests/support/schema-fixture.js';

const v26 = upgradeSteps.find((step) => step.version === 26);
assert.ok(v26);
const v25Steps = upgradeSteps.filter((step) => step.version < v26.version);
const throughV26 = [...v25Steps, v26];

function v25Database(path: string) {
  baselineDatabase(path);
  using db = new DatabaseSync(path);
  db.exec('DELETE FROM customers');
  upgradeSchema(db, { ...quiet, steps: v25Steps });
  for (const [table, records] of Object.entries(sample.before)) {
    for (const row of records) {
      const cols = Object.keys(row);
      db.prepare(`INSERT INTO ${table}(${cols.join(',')}) VALUES(${cols.map(() => '?').join(',')})`).run(...Object.values(row));
    }
  }
}

function readState(db: DatabaseSync) {
  return {
    schema: describeSchema(db),
    docs: rowsOf(db, 'flow_documents'),
    refs: rowsOf(db, 'flow_refs'),
    sites: rowsOf(db, 'customer_sites'),
    migrations: rowsOf(db, 'schema_migrations'),
  };
}

const snapshots = (dir: string) => readdirSync(join(dir, 'snapshots')).map((file) => join(dir, 'snapshots', file));

test('第 25 版升至第 26 版：保留单据和旧关联，每个有效的厂区编号另写一行，再打开不多写', (t) => {
  const w = workspace('erp-schema-v26-');
  t.after(w.close);
  v25Database(w.path);
  const before = readFileState(w.path);
  let upgraded;
  {
    using db = openBusinessDatabase(w.path, quiet);
    upgraded = readState(db);
    assert.ok(versions(db).includes(v26.version));
    assert.equal(versions(db).at(-1), SCHEMA_LATEST);
    assert.deepEqual(upgraded.docs, before.docs);
    assert.deepEqual(upgraded.sites, before.sites);
    assert.deepEqual(upgraded.refs.map(({ document_id, customer_id, site_id }) => ({ document_id, customer_id, site_id })), sample.after.flow_refs);
  }
  {
    using db = openBusinessDatabase(w.path, quiet);
    assert.deepEqual(readState(db), upgraded);
  }
  assert.equal(snapshots(w.dir).length, 1);
});

test('第 26 版厂区引用受外键、独立关联行和每单唯一约束', (t) => {
  const w = workspace('erp-schema-v26-constraints-');
  t.after(w.close);
  v25Database(w.path);
  using db = openBusinessDatabase(w.path, quiet);
  const siteRef = 'INSERT INTO flow_refs(document_id,site_id) VALUES(?,?)';
  rejects(db, siteRef, [3, 99], /FOREIGN KEY constraint failed/);
  rejects(db, 'INSERT INTO flow_refs(document_id,customer_id,site_id) VALUES(?,?,?)', [3, 1, 1]);
  accepts(db, siteRef, [3, 1]);
  rejects(db, siteRef, [3, 1], /UNIQUE constraint failed/);
});

function readFileState(path: string) {
  using db = new DatabaseSync(path, { readOnly: true });
  return readState(db);
}

function assertV26Rollback(w: ReturnType<typeof workspace>, error: RegExp, steps = throughV26) {
  const before = readFileState(w.path);
  assert.equal(before.schema.versions.at(-1), 25);
  assert.throws(() => openBusinessDatabase(w.path, { ...quiet, steps }).close(), error);
  assert.deepEqual(readFileState(w.path), before, '版本、结构和数据都回到第 25 版');
  const [snapshot, ...other] = snapshots(w.dir);
  assert.ok(snapshot);
  assert.deepEqual(other, []);
  assert.match(snapshot, /upgrade-v25-to-v26/);
  assert.deepEqual(readFileState(snapshot), before, '升级前的快照可读，结构和数据齐全');
}

test('第 26 步发现送货单上的厂区属于别的客户：退回 DDL、关联和版本，保留可读快照', (t) => {
  const w = workspace('erp-schema-v26-bad-owner-');
  t.after(w.close);
  v25Database(w.path);
  {
    using db = new DatabaseSync(w.path);
    db.exec(`INSERT INTO customers(id,name,contact,phone,address,notes,created_at,updated_at)
      VALUES(2,'虚构乙客户','','','','','2026-10-01','2026-10-01');
      UPDATE customer_sites SET customer_id=2 WHERE id=1;`);
  }
  assertV26Rollback(w, /第 25 版升级到第 26 版失败，已整体退回.*送货单厂区引用无效：SH-20261005-00001/);
});

test('第 26 步回填后出错：确认已写过厂区引用，整步退回并保留可读的升级前快照', (t) => {
  const w = workspace('erp-schema-v26-after-backfill-');
  t.after(w.close);
  v25Database(w.path);
  const version = {
    ...v26,
    up(db: DatabaseSync) {
      v26.up(db);
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM flow_refs WHERE site_id=1').get()?.n, 2);
      throw new Error('虚构：厂区引用回填后出错');
    },
  };
  assertV26Rollback(w, /第 25 版升级到第 26 版失败，已整体退回.*虚构：厂区引用回填后出错/, [...v25Steps, version]);
});
