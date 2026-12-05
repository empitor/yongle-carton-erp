// 财务页面的叫法和提示：金额列头、标签写“XX（元）”，不写“XX / 元”；没单号的往来照叫法词表写“叫法 月-日 金额”
// （modules/finance/web/parties/shared.ts 的 obligationSource）；按单位补税率默认选有待补单据的那一类
// （modules/finance/web/flow/TaxBatchDialog.tsx）；不是出错的说明用 Hint，不用红色 FormMessage；点开明细的滚动跟系统
// “减少动态效果”。纯函数和扫源码，虚构数据。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import ts from 'typescript';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import '../../../shared/business-pages/index.js';
import { FormDialog } from '../web/FormDialog.js';
import { manualWord, obligationSource } from '../web/parties/shared.js';
import { defaultTaxKind, pendingDeliveries } from '../web/flow/TaxBatchDialog.js';
import { unsyncedNotice } from '../web/reports/unsynced.js';

const WEB = 'modules/finance/web/';
/** 财务页面的全部源码：相对 WEB 的路径和内容 */
const webSources = () =>
  readdirSync(WEB, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.tsx?$/.test(f))
    .map((f) => [f.replaceAll('\\', '/'), readFileSync(WEB + f, 'utf8')] as const);
const source = (file: string) => readFileSync(WEB + file, 'utf8');

test('财务页面的金额列头和标签写“收入（元）”，不写“收入 / 元”；没单号的往来不再写“手工记的一笔”', () => {
  for (const [file, text] of webSources()) {
    assert.doesNotMatch(text, /\/\s*元/, file + ' 里还有“/ 元”');
    assert.doesNotMatch(text, /手工记的/, file + ' 里还有“手工记的…”');
  }
});

test('编辑窗的金额框后面已有单位“元”，标签照栏目写“XX（元）”也不在窗口里重复；别的字段的标签照写', () => {
  const html = renderToStaticMarkup(
    h(FormDialog, {
      title: '虚构的窗口',
      fields: [
        { name: 'net', label: '不含税（元）', type: 'money' },
        { name: 'memo', label: '备注（元）' },
      ],
      submit: async () => undefined,
      close: () => {},
    }),
  );
  assert.match(html, />不含税</);
  assert.doesNotMatch(html, /不含税（元）/);
  assert.match(html, /备注（元）/);
});

test('没单号的往来写“叫法 月-日 金额”：手工新建的叫“手工应收”“手工应付”，期初往来、压款利息也带日期和金额，同一单位的两笔分得清', () => {
  const manual = { source_number: null, record_kind: null, kind: 'receivable', date: '2026-01-31', amount_cents: 100 };
  assert.equal(obligationSource(manual), '手工应收 01-31 1.00');
  assert.equal(obligationSource({ ...manual, kind: 'payable', amount_cents: 250000 }), '手工应付 01-31 2,500.00');
  assert.equal(obligationSource({ ...manual, record_kind: 'opening' }), '期初往来 01-31 1.00');
  assert.equal(obligationSource({ ...manual, record_kind: 'interest' }), '压款利息 01-31 1.00');
  assert.equal(obligationSource({ ...manual, source_number: 'SH-001' }), 'SH-001', '有单号的写单号');
  // 多付转抵窗：同一单位两笔手工记的往来，选项上分得清
  assert.notEqual(obligationSource(manual), obligationSource({ ...manual, date: '2026-02-03' }));
  assert.notEqual(obligationSource(manual), obligationSource({ ...manual, amount_cents: 200 }));
});

test('按单位补税率：当月送货单有待补的默认选客户；只有到货单待补时默认选供应商；还没读到时先选客户', () => {
  assert.equal(defaultTaxKind(3), 'customer');
  assert.equal(defaultTaxKind(0), 'supplier');
  assert.equal(defaultTaxKind(undefined), 'customer');
  // 数的是当月待补税率的送货单（理论收入）
  assert.deepEqual(pendingDeliveries('2026-01'), [
    'GET /finance/monthly-report/detail',
    { query: { period: '2026-01', metric: 'theoreticalIncome', missingTax: '1', pageSize: 1 } },
  ]);
});

test('补税率窗和单张补税率的栏目叫“含税口径”（栏目表的叫法），不叫“口径”', () => {
  for (const file of ['flow/TaxBatchDialog.tsx', 'flow/ResolveTax.tsx']) {
    const text = source(file);
    assert.doesNotMatch(text, /label="口径"|<th>口径<\/th>|行口径'/, file);
    assert.match(text, /fieldRegistry\.label\('taxMode'\)/, file);
  }
});

test('不是出错的说明用 Hint：作废凭证窗“这张来自业务单据”、正式报表前的提醒不用红色 FormMessage', () => {
  assert.match(source('ledger/VoucherDialogs.tsx'), /<Hint>\s*这张来自业务单据/);
  const reports = source('reports/FormalReports.tsx');
  assert.doesNotMatch(reports, /<FormMessage>\{notice\.text\}/);
  assert.doesNotMatch(reports, /notice\.tone ===/, '颜色在 unsyncedNotice 定，正式报表不就地换算');
});

test('“业务单据还没进财务”各页同一个颜色：没能进、还没进是 warning，正在记进是 info，都画成 Hint', () => {
  const readiness = {
    period: '2026-01', ready: false, count: 0, reversalCount: 0, amount: 0, deliveryAmount: 0,
    unsynced: 2, syncFailed: false, unsyncedSources: [], rows: [],
  };
  assert.equal(unsyncedNotice({ ...readiness, syncFailed: true }, 'settled')?.tone, 'warning');
  assert.equal(unsyncedNotice(readiness, 'moving')?.tone, 'info');
  assert.equal(unsyncedNotice(readiness, 'settled')?.tone, 'warning');
  assert.equal(unsyncedNotice(readiness, 'checking'), null);
  // 概览、月度台账、业务单据页的那一行和正式报表一样用 Hint
  assert.doesNotMatch(source('reports/unsynced.tsx'), /FormMessage/);
});

test('“手工应收 / 手工应付”只在 parties/shared.ts 拼一处，应收应付的字眼也只认 kindWord 那一份', () => {
  assert.equal(manualWord('receivable'), '手工应收');
  assert.equal(manualWord('payable'), '手工应付');
  for (const [file, text] of webSources()) {
    if (file !== 'parties/shared.ts') assert.doesNotMatch(text, /'手工' \+/, file + ' 自己拼了“手工…”');
    assert.doesNotMatch(text, /=== 'payable' \? '应付' : '应收'/, file + ' 把应收应付的字眼反着又写了一遍');
  }
});

/** 标签写成了带“（元）”的：字面量以“（元）”结尾、fieldRegistry.unitLabel(…, '元')、已登记栏目的 fieldTitle(…)；条件式两边都要是 */
function hasYuan(node: ts.Expression): boolean {
  if (ts.isParenthesizedExpression(node)) return hasYuan(node.expression);
  if (ts.isConditionalExpression(node)) return hasYuan(node.whenTrue) && hasYuan(node.whenFalse);
  if (ts.isStringLiteralLike(node)) return node.text.endsWith('（元）');
  if (!ts.isCallExpression(node)) return false;
  const callee = node.expression.getText();
  if (callee === 'fieldTitle') return true;
  const unit = node.arguments[1];
  return callee === 'fieldRegistry.unitLabel' && !!unit && ts.isStringLiteralLike(unit) && unit.text === '元';
}

/** 金额列：mon(…)，和第三个参数里写了 money: true 的 col(…) */
function isMoneyColumn(call: ts.CallExpression) {
  const name = call.expression.getText();
  if (name === 'mon') return true;
  const options = call.arguments[2];
  return (
    name === 'col' && !!options && ts.isObjectLiteralExpression(options) &&
    options.properties.some(
      (p) => ts.isPropertyAssignment(p) && p.name.getText() === 'money' && p.initializer.kind === ts.SyntaxKind.TrueKeyword,
    )
  );
}

test('财务的金额列（mon、带 money: true 的 col）标签都带“（元）”，手机卡片上的列名跟着表头也带单位', () => {
  const missing: string[] = [];
  let seen = 0;
  for (const [file, text] of webSources()) {
    const sourceFile = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node) && isMoneyColumn(node)) {
        seen++;
        const label = node.arguments[1];
        if (!label || !hasYuan(label)) {
          const line = sourceFile.getLineAndCharacterOfPosition(node.getStart()).line + 1;
          missing.push(file + ':' + line + ' ' + (label?.getText() ?? '（没写标签）'));
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
  }
  assert.ok(seen > 50, '扫到的金额列太少（' + seen + '），扫法可能失灵了');
  assert.deepEqual(missing, [], '这些金额列的标签没带“（元）”');
  // 扫法自己：认得出没带单位的写法
  const probe = ts.createSourceFile(
    'probe.tsx',
    "mon('a', '余额'); col('b', x ? '应收' : '应收（元）', { money: true }); mon('c', fieldRegistry.unitLabel('余额', '元'));",
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const calls = probe.statements.flatMap((s) =>
    ts.isExpressionStatement(s) && ts.isCallExpression(s.expression) ? [s.expression] : [],
  );
  assert.deepEqual(
    calls.map((c) => [isMoneyColumn(c), hasYuan(c.arguments[1])]),
    [[true, false], [true, false], [true, true]],
  );
});

test('凭证详情的分录表头和凭证编辑窗一样写“借方（元）”“贷方（元）”（编辑窗的列名在 VoucherEntryRow.tsx 的 entryHeads）', () => {
  for (const file of ['ledger/VoucherPanel.tsx', 'ledger/VoucherEntryRow.tsx']) {
    const text = source(file);
    assert.match(text, /fieldRegistry\.unitLabel\('借方', '元'\)/, file);
    assert.match(text, /fieldRegistry\.unitLabel\('贷方', '元'\)/, file);
  }
  // 手机上表头藏起来，凭证详情合计行的两个数要自己标上借方、贷方
  const tfoot = /<tfoot>[\s\S]*<\/tfoot>/.exec(source('ledger/VoucherPanel.tsx'))?.[0] ?? '';
  assert.match(tfoot, /data-label=\{debitHead\}[\s\S]*data-label=\{creditHead\}/);
});

test('点开明细的滚动跟系统“减少动态效果”：财务页面不写死平滑滚动', () => {
  for (const [file, text] of webSources())
    assert.doesNotMatch(text, /behavior:\s*'smooth'/, file + ' 写死了平滑滚动，照 prefersReducedMotion() 选');
  assert.match(source('overview/OverviewPage.tsx'), /prefersReducedMotion\(\) \? 'auto' : 'smooth'/);
});
