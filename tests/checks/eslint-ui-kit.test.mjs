// 代码检查 use-ui-kit（scripts/eslint-local-rules.mjs）的样例：前端手写公共件已经管的出错和“正在读取”提示、列表行点开、
// 菜单项、列表工具栏，引 pdf.js，都被拦；取值里的 'error'、别的提示色、公共件本身的用法不拦。范围在 eslint.config.js。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { localRules } from '../../scripts/eslint-local-rules.mjs';

const RULE = 'local/use-ui-kit';
const linter = new Linter({ configType: 'flat' });
const config = (options) => [
  {
    files: ['**/*.tsx'],
    languageOptions: { parser: tseslint.parser },
    plugins: { local: { rules: localRules } },
    rules: { [RULE]: options ? ['error', options] : 'error' },
  },
];

/** 一段代码被规则拦下的报错编号（解析不了直接失败） */
const hits = (code, options) => {
  const messages = linter.verify(code, config(options), { filename: 'page.tsx' });
  assert.deepEqual(messages.filter((m) => m.fatal), [], code);
  return messages.filter((m) => m.ruleId === RULE).map((m) => m.messageId);
};
// 头一回解析要先装好 TypeScript（一秒多），放在测试外面，不算进第一条的用时
hits('<p />;');
const blocked = (cases) => {
  for (const [code, messageId] of cases) assert.deepEqual(hits(code), [messageId], code);
};

test('类名位置上写出错样式被拦：属性、花括号、拼类名的函数、条件、模板、*Class 属性、数组拼接', () =>
  blocked([
    ['<p className="error">x</p>;', 'errorClass'],
    ["<p className={'form-error'}>x</p>;", 'errorClass'],
    ["<p className={cn('error')}>x</p>;", 'errorClass'],
    ["const c = cn('field', bad && 'error');", 'errorClass'],
    ["<p className={bad ? 'operation-error' : undefined}>x</p>;", 'errorClass'],
    ['<p className={`operation-error ${extra}`}>x</p>;', 'errorClass'],
    ["<p className={['field', bad && 'error'].filter(Boolean).join(' ')}>x</p>;", 'errorClass'],
    ["const cols = [{ key: 'name', cellClass: (r) => (r.bad ? 'error' : '') }];", 'errorClass'],
    ["const rowClass = 'error';", 'errorClass'],
    ['<p className="record-hint tone-danger">x</p>;', 'dangerHint'],
    ["<p className={'record-hint ' + (bad ? 'tone-danger' : '')}>x</p>;", 'dangerHint'],
  ]));

test('公共件的类名写在哪个字符串里都被拦（子类名也算）', () =>
  blocked([
    ['<div className="form-message tone-danger">x</div>;', 'kitClass'],
    ["const close = 'form-message-close';", 'kitClass'],
    ['<div className="form-alert">x</div>;', 'kitClass'],
    ['<tr className="record-row">x</tr>;', 'kitClass'],
    ['<div className="list-toolbar">x</div>;', 'kitClass'],
    ["const parts = { search: 'wide list-search' };", 'kitClass'],
  ]));

test('Hint 当红色出错提示、手写“正在读取”、行上手写点击、手写菜单项被拦', () =>
  blocked([
    ['<Hint tone="danger">x</Hint>;', 'hintDanger'],
    ["<Hint tone={bad ? 'danger' : 'info'}>x</Hint>;", 'hintDanger'],
    ['<p>正在读取…</p>;', 'loading'],
    ["const text = '正在读取订单';", 'loading'],
    ['const text = `正在读取${what}`;', 'loading'],
    ['<tr onClick={open}><td>x</td></tr>;', 'rowClick'],
    ['<tr onKeyDown={key}><td>x</td></tr>;', 'rowClick'],
    ['<button role="menuitem">x</button>;', 'menuItem'],
    ["<li role={'menuitemcheckbox'}>x</li>;", 'menuItem'],
    ["const props = { role: 'menuitem', tabIndex: -1 };", 'menuItem'],
  ]));

test('pdf.js 引一次就拦：静态、动态、只引类型、类型里的 import()、后台线程地址', () =>
  blocked([
    ["import { getDocument } from 'pdfjs-dist';", 'pdf'],
    ["const pdf = await import('pdfjs-dist/build/pdf.mjs');", 'pdf'],
    ["import type { PDFDocumentProxy } from 'pdfjs-dist';", 'pdf'],
    ["type Doc = import('pdfjs-dist').PDFDocumentProxy;", 'pdf'],
    ["const worker = new URL('pdfjs-dist/build/pdf.worker.mjs', import.meta.url);", 'pdf'],
  ]));

test('不当类名用的 error、别的提示色、公共件本身的用法不拦', () => {
  for (const code of [
    "const issue = { severity: 'error', message: 'x' };",
    "if (state === 'error') retry();",
    "<p className={state === 'error' ? 'aii-text-danger' : ''}>x</p>;",
    "<p className={pick(state, 'error')}>x</p>;",
    '<Status tone="error" />;',
    '<p className="error-count field-error">x</p>;',
    '<Hint tone="warning">x</Hint>;',
    '<p className="record-hint tone-warning">x</p>;',
    '<FormMessage close={close}>出错了</FormMessage>;',
    '<Loading what="订单" />;',
    '<p title="正在保存">x</p>;',
    '<tr className="sub"><td onClick={edit}>x</td></tr>;',
    '<DataRow onClick={open} />;',
    '<div role="menu"><MenuItem onSelect={go}>x</MenuItem></div>;',
    "import './list-toolbar-extra.css';",
    "import { openPdf } from '../../core/web/index.js';",
    "const name = 'pdfjs';",
  ])
    assert.deepEqual(hits(code), [], code);
});

test('登录页登记的 form-alert 放过，别的公共件类名照拦；登记不存在的类名配置就报错', () => {
  assert.deepEqual(hits('<div className="form-alert">x</div>;', { allow: ['form-alert'] }), []);
  assert.deepEqual(hits('<div className="form-message">x</div>;', { allow: ['form-alert'] }), ['kitClass']);
  assert.throws(() => hits('<p />;', { allow: ['error'] }), /allow/);
});
