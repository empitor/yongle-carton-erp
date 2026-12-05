// 辅助核算（客户、供应商、部门、员工、项目）的叫法和“每种怎么填”只在 modules/finance/shared/labels.ts 写一份；
// 启用期初表和凭证窗按员工记的两个框（web/ledger/AuxiliaryInput.tsx），读屏名带行号。虚构数据，渲染成 HTML 看。
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { auxiliaryInputNames } from '../shared/labels.js';
import { OpeningTable } from '../web/enable.js';
import { EntryRow, entryHeads } from '../web/ledger/VoucherEntryRow.js';
import { auxiliaryRequired } from '../web/ledger/AuxiliaryInput.js';

const FINANCE_DIR = 'modules/finance';
const LABELS_FILE = 'shared/labels.ts';
/** 只有辅助核算才有的三种（客户、供应商别处也按往来单位列，不算） */
const AUX_ONLY = { department: '部门', employee: '员工', project: '项目' };
/** 种类配叫法的两种写法：department: '部门'，或 ['department', '部门'] */
const pairs = (kind: string, name: string) => new RegExp(`(\\[\\s*'${kind}'\\s*,|\\b${kind}\\s*:)\\s*'${name}'`);

test('辅助核算的叫法清单只在 shared/labels.ts 写一份（凭证窗、科目设置、启用期初都从它取）', () => {
  const files = readdirSync(FINANCE_DIR, { recursive: true, encoding: 'utf8' })
    .map((f) => f.replaceAll('\\', '/'))
    .filter((f) => /\.tsx?$/.test(f) && !f.startsWith('tests/') && f !== LABELS_FILE);
  const copies = files.filter((f) => {
    const text = readFileSync(join(FINANCE_DIR, f), 'utf8');
    return Object.entries(AUX_ONLY).every(([kind, name]) => pairs(kind, name).test(text));
  });
  assert.deepEqual(copies, []);
});

test('每种辅助怎么填：客户、供应商从档案选（没有两格），员工填工号和姓名，部门、项目填编号和名称', () => {
  assert.deepEqual(auxiliaryInputNames, {
    customer: null,
    supplier: null,
    department: ['编号', '名称'],
    employee: ['工号', '姓名'],
    project: ['编号', '名称'],
  });
});

test('启用期初表：按员工记的每一行，工号、姓名两个框的读屏名带行号（“第 2 行员工工号”）', () => {
  const row = (auxId: string) => ({
    accountCode: '122101', auxId, auxName: '虚构员工', debit: '', credit: '', yearDebit: '', yearCredit: '',
  });
  const html = renderToStaticMarkup(
    h(OpeningTable, { rows: [row('E01'), row('E02')], setRows: () => {}, options: [], auxKind: () => 'employee' as const, sum: () => 0 }),
  );
  for (const label of ['第 1 行员工工号', '第 1 行员工姓名', '第 2 行员工工号', '第 2 行员工姓名'])
    assert.match(html, new RegExp(`aria-label="${label}"`));
});

test('凭证窗的分录：按员工记的科目和启用期初一样是工号、姓名两格，读屏名带行号；没填全时说要填哪两项', () => {
  const accounts = { options: [], cashCodes: new Set<string>(), auxKinds: new Map([['122101', 'employee' as const]]) };
  const line = { accountCode: '122101', description: '', debit: '', credit: '', cashFlow: '', auxId: 'E01', auxName: '虚构员工' };
  const html = renderToStaticMarkup(h(EntryRow, { line, index: 1, accounts, update: () => {} }));
  for (const label of ['第 2 行员工工号', '第 2 行员工姓名']) assert.match(html, new RegExp(`aria-label="${label}"`));
  assert.equal(auxiliaryRequired('employee'), '要填员工工号和姓名');
  assert.equal(auxiliaryRequired('customer'), '要选客户');
});

test('凭证窗的分录：手机上表头藏起来，每格上面的列名和表头同一份（entryHeads），删除那格不标', () => {
  const accounts = { options: [], cashCodes: new Set(['1002']), auxKinds: new Map([['1002', 'employee' as const]]) };
  const line = { accountCode: '1002', description: '', debit: '', credit: '', cashFlow: '', auxId: '', auxName: '' };
  const html = renderToStaticMarkup(h(EntryRow, { line, index: 0, accounts, update: () => {}, remove: () => {} }));
  const labels = [...html.matchAll(/<td[^>]*data-label="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(labels, Object.values(entryHeads));
  assert.equal((html.match(/<td/g) ?? []).length, labels.length + 1);
});
