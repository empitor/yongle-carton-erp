// 财务的升级步骤（modules/finance/schema/upgrade-*.ts）不引同模块现行的建表语句（finance-*.ts）：
// 现行建表以后会改，升级步骤要照它当时的样子建表，所以各步自己留一份固定的建表语句。
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const SCHEMA_DIR = new URL('../schema/', import.meta.url);
/** 放现行完整建表的文件（finance-ledger.ts、finance-costs.ts、finance-dealings.ts） */
const currentDdl = /^\.\/finance-[\w-]+\.js$/;

/** 一份源码引了哪些模块路径（静态 import、export from、动态 import） */
function importsOf(file: string, text: string) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier))
      found.push(node.moduleSpecifier.text);
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [first] = node.arguments;
      if (first && ts.isStringLiteralLike(first)) found.push(first.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** 引了现行建表文件的：[文件, 引的路径] */
const offenders = (file: string, text: string) => importsOf(file, text).filter((p) => currentDdl.test(p)).map((p) => [file, p]);

test('财务的升级步骤不引同模块现行的建表语句，各步自己留一份固定的', () => {
  const upgrades = readdirSync(SCHEMA_DIR).filter((name) => /^upgrade-.*\.ts$/.test(name));
  assert.ok(upgrades.length >= 3, '找得到升级步骤文件');
  assert.deepEqual(
    upgrades.flatMap((name) => offenders(name, readFileSync(new URL(name, SCHEMA_DIR), 'utf8'))),
    [],
  );
});

test('检查认得出各种引法：import、export from、动态 import；引别的不算', () => {
  assert.deepEqual(offenders('a.ts', "import { finEventLinesSql } from './finance-ledger.js';"), [['a.ts', './finance-ledger.js']]);
  assert.deepEqual(offenders('a.ts', "export { x } from './finance-costs.js';"), [['a.ts', './finance-costs.js']]);
  assert.deepEqual(offenders('a.ts', "const m = await import('./finance-dealings.js');"), [['a.ts', './finance-dealings.js']]);
  assert.deepEqual(offenders('a.ts', "import { registries } from '../../core/server/index.js';"), []);
});
