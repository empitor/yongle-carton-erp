import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ownTableViolations } from './module-own-tables.js';
import { sqlFacts } from './module-sql.js';

const opening = 'modules/core/server/backup/versioned-sqlite.ts';
const spec = 'modules/core/server/backup/versioned-sqlite-spec.ts';
const checkedSource = `
const max = 0x7fff_ffff;
export const latestOf = (spec: { version: number }) => {
  const version = spec.version;
  if (!Number.isInteger(version) || version < 1 || version > max) throw new Error('version');
  return version;
};
`;
const importVersion = "import { latestOf } from './versioned-sqlite-spec.js';";
const assignVersion = 'db.exec(`PRAGMA user_version=${latestOf(spec)}`);';
const update = importVersion + assignVersion;

const findings = (source = update, validator = checkedSource, file = opening) => ownTableViolations(
  file,
  sqlFacts(file, source),
  { readFile: (path) => path === spec ? validator : undefined },
).map(({ what }) => what);

test('已证明的 SQLite 版本整数可以写入 user_version', () => {
  assert.deepEqual(findings(), []);
});

test('少一道范围或整数校验，或返回的值不一致，版本写入照常报错', () => {
  const unchecked = [
    checkedSource.replace('!Number.isInteger(version) || ', ''),
    checkedSource.replace('version < 1 || ', ''),
    checkedSource.replace('0x7fff_ffff', '0x8000_0000'),
    checkedSource.replace('return version;', 'return spec.version;'),
    checkedSource.replace('const version', 'let version'),
    checkedSource.replace("throw new Error('version');", 'version;'),
    checkedSource.replace('export const latestOf', 'export let latestOf'),
    'const Number = { isInteger: () => true };' + checkedSource,
  ];
  for (const validator of unchecked)
    assert.deepEqual(findings(update, validator), ['SQL 不是本文件写的（latestOf(spec)）'], validator);
});

test('版本写入证明不会转用于其它 SQL、调用位置或同名函数', () => {
  const otherStatements = [
    update.replace('user_version', 'application_id'),
    update.replace('latestOf(spec)}', 'latestOf(spec)}; SELECT 1'),
    'const latestOf = (input: unknown) => input;' + assignVersion,
    importVersion + 'function change(latestOf: (v: unknown) => string) {' + assignVersion + '}',
  ];
  for (const source of otherStatements)
    assert.ok(findings(source).includes('SQL 不是本文件写的（latestOf(spec)）'), source);
  const readsAnotherModule = update.replace('latestOf(spec)}', 'latestOf(spec)}; SELECT * FROM fin_events');
  assert.ok(findings(readsAnotherModule).includes('读 fin_events（财务）'));
  assert.deepEqual(findings(update, checkedSource, spec), ['SQL 不是本文件写的（latestOf(spec)）']);
});
