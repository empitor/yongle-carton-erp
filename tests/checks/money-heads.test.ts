// 全站前端（modules/*/web、src/）的金额栏目写“XX（元）”（docs/界面/叫法词表.md“栏目”“财务”：带单位的用 fieldTitle 取，
// 财务自己的用 fieldRegistry.unitLabel 拼）。拦三种漏写：
// 1. DataTable 的金额列：mon(…)、col(…) 写了 money: true，或 col(…) 的 render 里画了金额；
// 2. 手写表格：和画金额的格子同一列的 <th>（表头、格子分开写的列表 xxxHead / XxxCells 按名字配列）；
// 3. 手写表格认不出是不是金额时（表头、格子对不上列：表体在别的组件、用 map 铺列）：
//    右对齐的数字列（<th className="num">）不带“（元）”的，要在 NOT_MONEY 里按“文件：列名”逐列登记画的是什么。
// “画了金额”认 MONEY_TEXT 里的函数（yuan、displayAmount…）和直接显示的 amount、cents 一类字段，见 drawsMoney。
// 列名认得出这些写法：字面量“XX（元）”、fieldRegistry.unitLabel(…, '元')、fieldTitle(…)，以及同一文件或引进来的常量、对象属性。
// 扫源码，不渲染。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import ts from 'typescript';

/** 扫的目录：各模块的前端和 src/ */
const DIRS = [
  ...readdirSync('modules', { withFileTypes: true }).flatMap((d) => (d.isDirectory() && existsSync('modules/' + d.name + '/web') ? ['modules/' + d.name + '/web/'] : [])),
  'src/',
];

/** 手写表格里认不出是不是金额的数字列，确认不是金额后逐列登记：“文件：列名” → 画的是什么 */
const NOT_MONEY: Record<string, string> = {
  'modules/finance/web/SourceDetail.tsx：数量': '来源单据每行的数量，格子在 SourceLineRow 里画',
  'modules/core/web/DataTable.tsx：{c.label}': '列表表格的通用表头，列名取列定义；金额列由上面 mon、col 那一类查',
  'modules/flow/web/CompletionSections.tsx：领用（张）': '纸板领用张数，格子在 MaterialRow 里画',
  'modules/flow/web/CompletionSections.tsx：退料（张）': '纸板退料张数，格子在 MaterialRow 里画',
  'modules/flow/web/CorrectionImpact.tsx：原来': '更正前后对照，每行一个项目（数量、库存、金额），金额那几行在格子里写“元”',
  'modules/flow/web/CorrectionImpact.tsx：更正后': '同上一条',
  'modules/flow/web/CorrectionParts.tsx：现在': '更正窗每行现在的数量',
  'modules/flow/web/CorrectionParts.tsx：正确数量': '更正窗每行要改成的数量',
  'modules/flow/web/DeliveryLineRows.tsx：本次送货': '本次送货数量，格子在 LineRow 里画',
  'modules/flow/web/UntaskedCompletions.tsx：合格': '没排任务的完工合格数量',
  'modules/flow/web/UntaskedCompletions.tsx：报废': '没排任务的完工报废数量',
};

/** 一个文件：语法树第一次用到时才解析（只解析有表格的文件和它们引到的） */
type Src = { file: string; text: string; files: Map<string, Src>; readonly sf: ts.SourceFile };

/** 注释里的 JSDoc 用不到，不解析（省时间） */
const parseOptions = { languageVersion: ts.ScriptTarget.Latest, jsDocParsingMode: ts.JSDocParsingMode.ParseNone };

function source(file: string, text: string, files: Map<string, Src>): Src {
  let sf: ts.SourceFile | undefined;
  return {
    file,
    text,
    files,
    get sf() {
      return (sf ??= ts.createSourceFile(file, text, parseOptions, true, ts.ScriptKind.TSX));
    },
  };
}

/** 可能有要查的列：手写的 <th>，或 mon(…)、col(…) */
const HAS_COLUMNS = /<th\b|\b(mon|col)\s*\(/;

function load(): Map<string, Src> {
  const files = new Map<string, Src>();
  for (const dir of DIRS)
    for (const f of readdirSync(dir, { recursive: true, encoding: 'utf8' })) {
      if (!/\.tsx?$/.test(f)) continue;
      const file = (dir + f).replaceAll('\\', '/');
      files.set(file, source(file, readFileSync(file, 'utf8'), files));
    }
  return files;
}

/** 每个文件的名字表（名字 → 声明），第一次查这个文件时走一遍建好 */
const nameTables = new WeakMap<ts.SourceFile, Map<string, ts.Node[]>>();

/** 文件里按名字找的声明：变量的初值、函数（声明式的函数整个算） */
function declared(src: Src, name: string): ts.Node[] {
  let table = nameTables.get(src.sf);
  if (!table) {
    const names = new Map<string, ts.Node[]>();
    const add = (key: string, node: ts.Node) => names.set(key, [...(names.get(key) ?? []), node]);
    const visit = (n: ts.Node) => {
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) add(n.name.text, n.initializer);
      if (ts.isFunctionDeclaration(n) && n.name) add(n.name.text, n);
      ts.forEachChild(n, visit);
    };
    visit(src.sf);
    nameTables.set(src.sf, (table = names));
  }
  return table.get(name) ?? [];
}

/** 引进来的名字：同目录树里相对引用的那个文件和原名 */
function imported(src: Src, name: string): { src: Src; name: string } | undefined {
  for (const s of src.sf.statements) {
    if (!ts.isImportDeclaration(s) || !ts.isStringLiteral(s.moduleSpecifier)) continue;
    const bindings = s.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    const el = bindings.elements.find((e) => e.name.text === name);
    if (!el) continue;
    const base = join(dirname(src.file), s.moduleSpecifier.text).replaceAll('\\', '/').replace(/\.js$/, '');
    const target = src.files.get(base + '.ts') ?? src.files.get(base + '.tsx');
    return target && { src: target, name: (el.propertyName ?? el.name).text };
  }
}

/** 名字指的初值：同一文件的声明，没有就照引用去那个文件找 */
function resolve(src: Src, name: string): { src: Src; node: ts.Node }[] {
  const own = declared(src, name);
  if (own.length) return own.map((node) => ({ src, node }));
  const from = imported(src, name);
  return from ? declared(from.src, from.name).map((node) => ({ src: from.src, node })) : [];
}

/**
 * 名字是 list.map(([k, label]) => …) 回调的参数时，list 每一项里对应的那个值（list 是同一文件的数组常量）；
 * 不是这种参数回 undefined
 */
function mappedFrom(id: ts.Identifier, src: Src): ts.Node[] | undefined {
  for (let n: ts.Node = id; n.parent; n = n.parent) {
    if (!ts.isArrowFunction(n) && !ts.isFunctionExpression(n)) continue;
    const param = n.parameters[0]?.name;
    const whole = !!param && ts.isIdentifier(param) && param.text === id.text;
    const index =
      param && ts.isArrayBindingPattern(param)
        ? param.elements.findIndex((e) => ts.isBindingElement(e) && e.name.getText() === id.text)
        : -1;
    if (!whole && index < 0) continue;
    const call = n.parent;
    if (!ts.isCallExpression(call) || !ts.isPropertyAccessExpression(call.expression)) return undefined;
    if (call.expression.name.text !== 'map' || !ts.isIdentifier(call.expression.expression)) return undefined;
    const lists = declared(src, call.expression.expression.text).map(unwrap);
    const list = lists.length === 1 ? lists[0] : undefined;
    if (!list || !ts.isArrayLiteralExpression(list)) return undefined;
    return list.elements.map((item) => {
      const inner = unwrap(item);
      if (whole || !ts.isArrayLiteralExpression(inner)) return item;
      return inner.elements[index] ?? item;
    });
  }
}

/** 列名带“（元）”：字面量、unitLabel(…, '元')、fieldTitle(…)、条件式两边都是、常量、对象属性和 map 的参数照初值认 */
function hasYuan(node: ts.Node, src: Src, depth = 0): boolean {
  if (depth > 4) return false;
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) return hasYuan(node.expression, src, depth);
  if (ts.isConditionalExpression(node))
    return hasYuan(node.whenTrue, src, depth) && hasYuan(node.whenFalse, src, depth);
  if (ts.isStringLiteralLike(node)) return node.text.endsWith('（元）');
  if (ts.isIdentifier(node)) {
    const items = mappedFrom(node, src);
    if (items) return items.length > 0 && items.every((item) => hasYuan(item, src, depth + 1));
    const found = resolve(src, node.text);
    return found.length > 0 && found.every((d) => hasYuan(d.node, d.src, depth + 1));
  }
  if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
    const key = node.name.text;
    const found = resolve(src, node.expression.text).flatMap(({ src: s, node: obj }) =>
      ts.isObjectLiteralExpression(obj)
        ? obj.properties.flatMap((p) =>
            ts.isPropertyAssignment(p) && p.name.getText() === key ? [{ src: s, node: p.initializer }] : [],
          )
        : [],
    );
    return found.length > 0 && found.every((d) => hasYuan(d.node, d.src, depth + 1));
  }
  if (!ts.isCallExpression(node)) return false;
  const callee = node.expression.getText();
  if (callee === 'fieldTitle') return true;
  const unit = node.arguments[1];
  return callee === 'fieldRegistry.unitLabel' && !!unit && ts.isStringLiteralLike(unit) && unit.text === '元';
}

/**
 * 把金额写给人看的函数（分转元、元的金额、单价）。priceText 不算：它自己带“元/m²”“元/张”。
 * 金额改用新的函数画时加进来，不然认不出那一列是金额。
 */
const MONEY_TEXT = new Set(['yuan', 'centsText', 'displayAmount', 'amountText', 'plainPrice']);
/** 名字里带 amount、cents 的值（金额字段的叫法：amount、amount_cents、totalAmount、lineAmounts…） */
const MONEY_NAME = /amount|cents/i;
const calleeName = (call: ts.CallExpression) =>
  ts.isPropertyAccessExpression(call.expression) ? call.expression.name.text : call.expression.getText();

/**
 * 格子画了金额：调了 MONEY_TEXT 里的函数、直接显示名字像金额的值，或用到的常量、函数（同一文件的、引进来的）调了
 * MONEY_TEXT 里的函数。属性（事件处理、data-label、title）不是显示的内容，不看；常量、函数里只认 MONEY_TEXT，
 * 不按名字认（把金额拼进说明文字的函数不算金额列）。
 */
function drawsMoney(node: ts.Node, src: Src, seen = new Set<ts.Node>(), direct = true): boolean {
  if (seen.has(node)) return false;
  seen.add(node);
  let hit = false;
  const visit = (n: ts.Node) => {
    if (hit || ts.isJsxAttribute(n)) return;
    if (ts.isCallExpression(n) && MONEY_TEXT.has(calleeName(n))) hit = true;
    else if (direct && ts.isPropertyAccessExpression(n) && MONEY_NAME.test(n.name.text)) hit = true;
    else if (ts.isIdentifier(n) && !(ts.isPropertyAccessExpression(n.parent) && n.parent.name === n))
      hit = (direct && MONEY_NAME.test(n.text)) || resolve(src, n.text).some((d) => drawsMoney(d.node, d.src, seen, false));
    if (!hit) ts.forEachChild(n, visit);
  };
  visit(node);
  return hit;
}

/** 金额列：mon(…)、写了 money: true 或 render 画了金额的 col(…) */
function isMoneyColumn(call: ts.CallExpression, src: Src) {
  const name = call.expression.getText();
  if (name === 'mon') return true;
  const options = call.arguments[2];
  if (name !== 'col' || !options || !ts.isObjectLiteralExpression(options)) return false;
  return options.properties.some(
    (p) =>
      ts.isPropertyAssignment(p) &&
      ((p.name.getText() === 'money' && p.initializer.kind === ts.SyntaxKind.TrueKeyword) ||
        (p.name.getText() === 'render' && drawsMoney(p.initializer, src))),
  );
}

const tagOf = (n: ts.Node) =>
  ts.isJsxElement(n) ? n.openingElement.tagName.getText() : ts.isJsxSelfClosingElement(n) ? n.tagName.getText() : '';
const unwrap = (n: ts.Node): ts.Node =>
  ts.isParenthesizedExpression(n) || ts.isAsExpression(n) ? unwrap(n.expression) : n;
const isCell = (n: ts.Node) => tagOf(n) === 'th' || tagOf(n) === 'td';

/** 一行的格子（条件式里的格子、调一个函数画的也算一格）；有 map 铺的格子、别的写法时数不清，回 null */
function cellsOf(tr: ts.JsxElement | ts.JsxFragment): ts.Node[] | null {
  const cells: ts.Node[] = [];
  for (const c of tr.children) {
    if (ts.isJsxText(c)) continue;
    if (isCell(c)) cells.push(c);
    else if (ts.isJsxExpression(c)) {
      if (!c.expression) continue;
      const e = unwrap(c.expression);
      const one =
        (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && isCell(unwrap(e.right))) ||
        (ts.isConditionalExpression(e) && isCell(unwrap(e.whenTrue)) && isCell(unwrap(e.whenFalse))) ||
        (ts.isCallExpression(e) && !['map', 'flatMap'].includes(calleeName(e)));
      if (!one) return null;
      cells.push(c);
    } else return null;
  }
  return cells;
}

/** 在不在 <table> 里 */
const insideTable = (n: ts.Node): boolean => !!n.parent && (tagOf(n.parent) === 'table' || insideTable(n.parent));
/** 所在的那个声明（变量、函数）的名字 */
function enclosingName(n: ts.Node): string {
  for (let p: ts.Node | undefined = n; p; p = p.parent) {
    if ((ts.isVariableDeclaration(p) || ts.isFunctionDeclaration(p)) && p.name && ts.isIdentifier(p.name)) return p.name.text;
  }
  return '';
}

/** 这个元素里的元素（不进里面套的表格） */
function within(root: ts.Node, tag: string): ts.JsxElement[] {
  const out: ts.JsxElement[] = [];
  const visit = (n: ts.Node) => {
    if (n !== root && tagOf(n) === 'table') return;
    if (ts.isJsxElement(n) && tagOf(n) === tag) out.push(n);
    ts.forEachChild(n, visit);
  };
  visit(root);
  return out;
}

const thLabel = (th: ts.Node) =>
  ts.isJsxElement(th) ? th.children.map((c) => c.getText().trim()).join('') : '';
const thHasYuan = (th: ts.Node, src: Src) =>
  ts.isJsxElement(th) &&
  th.children.some((c) =>
    ts.isJsxText(c)
      ? c.text.trim().endsWith('（元）')
      : ts.isJsxExpression(c) && !!c.expression && hasYuan(c.expression, src),
  );
const isNumHead = (th: ts.Node) => {
  const attrs = ts.isJsxElement(th) ? th.openingElement.attributes : null;
  const cls = attrs?.properties.find((a) => ts.isJsxAttribute(a) && a.name.getText() === 'className');
  return !!cls && ts.isJsxAttribute(cls) && !!cls.initializer && /\bnum\b/.test(cls.initializer.getText());
};

type Found = { missing: string[]; unknown: string[]; columns: number };

/** 扫一个文件：漏写“（元）”的金额列，和认不出是不是金额、没带“（元）”的数字表头 */
function scan(src: Src): Found {
  const found: Found = { missing: [], unknown: [], columns: 0 };
  const at = (n: ts.Node) => src.file + ':' + (src.sf.getLineAndCharacterOfPosition(n.getStart()).line + 1);
  const visit = (n: ts.Node) => {
    if (ts.isCallExpression(n) && isMoneyColumn(n, src)) {
      found.columns++;
      const label = n.arguments[1];
      if (!label || !hasYuan(label, src)) found.missing.push(at(n) + ' ' + (label?.getText() ?? '（没写标签）'));
    }
    if (tagOf(n) === 'table') table(n);
    else if (ts.isJsxFragment(n) && n.children.some((c) => tagOf(c) === 'th') && !insideTable(n)) headParts(n);
    ts.forEachChild(n, visit);
  };
  // 表头和格子分开写的（列表的 xxxHead 和 XxxCells，各回一段 <></>）：按名字配，xxxHead 配名字以 xxx 开头的那段格子
  const headParts = (head: ts.JsxFragment) => {
    const prefix = enclosingName(head).replace(/Head$/, '').toLowerCase();
    const bodies: ts.Node[][] = [];
    const collect = (n: ts.Node) => {
      if (ts.isJsxFragment(n) && n.children.some((c) => tagOf(c) === 'td') && prefix && enclosingName(n).toLowerCase().startsWith(prefix)) {
        const cells = cellsOf(n);
        if (cells) bodies.push(cells);
      }
      ts.forEachChild(n, collect);
    };
    collect(src.sf);
    columns(cellsOf(head), bodies, head.children.filter((c) => tagOf(c) === 'th'));
  };
  const table = (t: ts.Node) => {
    const headRow = within(t, 'thead').flatMap((h) => within(h, 'tr'))[0];
    if (!headRow) return;
    const bodies = ['tbody', 'tfoot']
      .flatMap((tag) => within(t, tag))
      .flatMap((b) => within(b, 'tr'))
      .flatMap((tr) => {
        const cells = cellsOf(tr);
        return cells ? [cells] : [];
      });
    columns(cellsOf(headRow), bodies, within(headRow, 'th'));
  };
  /** 表头一格格和格子行按列配；配不上（数不清、格数不同）的按 allHeads 逐个当认不出的看 */
  const columns = (heads: ts.Node[] | null, bodies: ts.Node[][], allHeads: ts.Node[]) => {
    const rows = bodies.filter((cells) => !!heads && cells.length === heads.length);
    const headCells: ts.Node[] = heads ?? allHeads;
    headCells.forEach((th, i) => {
      // 没写字的表头（操作列、勾选列，只有 aria-label）不是栏目名，不看
      if (tagOf(th) !== 'th' || !thLabel(th) || thHasYuan(th, src)) return;
      if (rows.length) {
        if (rows.some((cells) => drawsMoney(cells[i], src))) {
          found.columns++;
          found.missing.push(at(th) + ' ' + thLabel(th));
        }
      } else if (isNumHead(th)) found.unknown.push(src.file + '：' + thLabel(th));
    });
  };
  visit(src.sf);
  return found;
}

test('前端画金额的列，列名都带“（元）”；认不出是不是金额的数字表头逐列登记过', () => {
  const missing: string[] = [];
  const unknown: string[] = [];
  let columns = 0;
  for (const src of load().values()) {
    if (!HAS_COLUMNS.test(src.text)) continue;
    const f = scan(src);
    missing.push(...f.missing);
    unknown.push(...f.unknown);
    columns += f.columns;
  }
  assert.ok(columns > 60, '扫到的金额列太少（' + columns + '），扫法可能失灵了');
  assert.deepEqual(missing, [], '这些金额列的列名没带“（元）”（照叫法词表写“XX（元）”，财务自己的用 fieldRegistry.unitLabel 拼）');
  assert.deepEqual(
    unknown.filter((k) => !(k in NOT_MONEY)),
    [],
    '这些数字表头认不出是不是金额：是金额的写“XX（元）”，不是的登记进 NOT_MONEY 写明画的是什么',
  );
  assert.deepEqual(
    Object.keys(NOT_MONEY).filter((k) => !unknown.includes(k)),
    [],
    'NOT_MONEY 里这几条已经认得出或不在了，删掉',
  );
});

test('扫法自己：认得出漏写“（元）”的金额列和手写金额表头，带了的不报，认不出的数字表头要登记', () => {
  const text = `
    const heads = { owed: fieldRegistry.unitLabel('未结', '元'), left: '未结' };
    const cols = [
      mon('a', '余额'),
      col('b', x ? '应收' : '应收（元）', { money: true }),
      col('c', '可省', { num: true, render: (r) => yuan(r.c) }),
      col('d', '天数', { num: true, render: (r) => r.d + ' 天' }),
      mon('e', fieldRegistry.unitLabel('余额', '元')),
    ];
    const total = (r) => yuan(r.total);
    const t1 = (
      <table>
        <thead><tr><th>日期</th><th className="num">金额</th><th className="num">{heads.left}</th><th className="num">{heads.owed}</th><th className="num">数量</th><th className="num">合计</th></tr></thead>
        <tbody>{rows.map((r) => (
          <tr><td>{r.date}</td><td>{yuan(r.amount)}</td><td>{yuan(r.left)}</td><td>{yuan(r.owed)}</td><td>{r.qty}</td>{r.total ? <td>{total(r)}</td> : <td />}</tr>
        ))}</tbody>
      </table>
    );
    const t2 = <table><thead><tr><th className="num">比例</th><th>说明</th></tr></thead><tbody>{rows.map(Row)}</tbody></table>;
    const pairs = [['a', fieldRegistry.unitLabel('借方', '元')], ['b', '贷方']] as const;
    const t3 = <table><thead><tr>{pairs.map(([k, label]) => <th key={k} className="num">{label}</th>)}</tr></thead></table>;
    const listHead = (sortHead) => (<>{sortHead('单号', 'first')}<th className="num">金额</th><th className="num">{fieldTitle('amount')}</th><th className="num">数量</th><th className="num">合计</th></>);
    function ListCells({ row }) {
      return (<><td>{row.number}</td><td>{displayAmount(row.total)}</td><td>{row.amount}</td><td>{row.quantity}<small>{priceText(row.price)}</small></td><td>{row.lineAmounts[0]}</td></>);
    }
    const t4 = (
      <table><thead><tr><th aria-label="操作" /><th>单据</th></tr></thead>
        <tbody><tr><td><button onClick={() => pay(r.amount)} /></td><td title={yuan(r.amount)}>{r.number}</td></tr></tbody></table>
    );`;
  const files = new Map<string, Src>();
  const src = source('probe.tsx', text, files);
  files.set(src.file, src);
  const found = scan(src);
  assert.deepEqual(found.missing.map((m) => m.replace(/^probe\.tsx:\d+ /, '')), [
    "'余额'",
    "x ? '应收' : '应收（元）'",
    "'可省'",
    '金额',
    '{heads.left}',
    '合计',
    // 表头、格子分开写的列表：displayAmount 画的、直接显示 amount 一类字段的；带 priceText（自带单位）的数量列不算
    '金额',
    '合计',
  ]);
  assert.deepEqual(found.unknown, ['probe.tsx：比例', 'probe.tsx：{label}']);
});
