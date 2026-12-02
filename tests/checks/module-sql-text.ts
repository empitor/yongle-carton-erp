// 把源码里写出来的 SQL 文字（字面量、模板、+ 拼接、concat）合成一段字符串，每个字符带它在源码里的行号。module-sql.ts 和检查①共用。
import ts from 'typescript';

/** node：合成它的那个表达式（检查①认整句、认嵌在别的拼接里的模板用） */
export type SqlString = { text: string; line: number; lines: number[]; splices: string[]; spliceNodes: ts.Expression[]; node: ts.Expression };

export const spliceIndex = (sql: string, at: number) => sql.slice(0, sql.indexOf('\u0001', at)).split('\u0001').length - 1;
export const spliceAt = (sql: string, at: number, splices: readonly string[]) => splices[spliceIndex(sql, at)] ?? '?';

const isPlus = (n: ts.Node): n is ts.BinaryExpression =>
  ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken;
/** 字符串的 .concat(…)：接在本文件写出来的 SQL 文字后面的才算（数组的 concat 不算） */
const isConcat = (n: ts.Node): n is ts.CallExpression & { expression: ts.PropertyAccessExpression } =>
  ts.isCallExpression(n) &&
  ts.isPropertyAccessExpression(n.expression) &&
  n.expression.name.text === 'concat' &&
  writtenSql(n.expression.expression);

/** 本文件里写出来的 SQL 文字：字面量、模板、+ 拼接（有一段是写出来的）、字符串的 concat、两边都是这些的 ?: */
export function writtenSql(n: ts.Expression): boolean {
  if (ts.isParenthesizedExpression(n)) return writtenSql(n.expression);
  if (ts.isStringLiteralLike(n) || ts.isTemplateExpression(n)) return true;
  if (isPlus(n)) return writtenSql(n.left) || writtenSql(n.right);
  if (ts.isConditionalExpression(n)) return writtenSql(n.whenTrue) && writtenSql(n.whenFalse);
  return isConcat(n);
}

/** 一处反斜杠转义在值里占几个 UTF-16 单元、在源码里占几个字符；续行（反斜杠接换行、U+2028、U+2029）在值里不占 */
function escapeUnitsAndStep(raw: string, i: number): { units: number; step: number } {
  const next = raw[i + 1];
  if (/[\n\r\u2028\u2029]/.test(next)) return { units: 0, step: raw.startsWith('\r\n', i + 1) ? 3 : 2 };
  if (next === 'u' && raw[i + 2] === '{') {
    const close = raw.indexOf('}', i + 3);
    if (close > i + 3) {
      const cp = Number.parseInt(raw.slice(i + 3, close), 16);
      return { units: cp > 0xffff ? 2 : 1, step: close - i + 1 };
    }
  }
  if (next === 'u') return { units: 1, step: 6 };
  if (next === 'x') return { units: 1, step: 4 };
  return { units: 1, step: 2 };
}

/**
 * 值里每个 UTF-16 编码单元在源码里的行号（表情等代理对占 2 个单元）：先对回它在源码里的位置，
 * 分行照 TypeScript 的（U+2028、U+2029 也算换行，CRLF 算一个）。
 */
function literalCharLines(source: ts.SourceFile, node: ts.LiteralLikeNode): number[] {
  const start = node.getStart(source) + 1;
  const endTrim = ts.isTemplateHead(node) || ts.isTemplateMiddle(node) ? 2 : 1;
  const raw = source.text.slice(start, node.getEnd() - endTrim);
  const lineStarts = source.getLineStarts();
  let line = source.getLineAndCharacterOfPosition(start).line;
  if (!/[\n\r\u2028\u2029]/.test(raw)) return Array<number>(node.text.length).fill(line + 1);
  const out: number[] = [];
  for (let i = 0; i < raw.length; ) {
    while (lineStarts[line + 1] <= start + i) line++;
    const { units, step } = raw[i] === '\\' ? escapeUnitsAndStep(raw, i) : { units: 1, step: raw.startsWith('\r\n', i) ? 2 : 1 };
    for (let u = 0; u < units; u++) out.push(line + 1);
    i += step;
  }
  while (out.length < node.text.length) out.push(line + 1);
  return out.slice(0, node.text.length);
}

/** 把单个表达式合成一段 SqlString（collectStrings 和片段证明共用） */
export function buildSqlString(source: ts.SourceFile, expr: ts.Expression): SqlString {
  const lineOf = (n: ts.Node) => source.getLineAndCharacterOfPosition(n.getStart(source)).line + 1;
  const spliceName = (e: ts.Node) => /^[\w.$]+/.exec(e.getText(source))?.[0] ?? '?';
  const parts: string[] = [],
    lines: number[] = [],
    rest: ts.Expression[] = [];
  const pushLit = (node: ts.LiteralLikeNode) => {
    parts.push(node.text);
    for (const l of literalCharLines(source, node)) lines.push(l);
  };
  const pushTpl = (n: ts.TemplateExpression) => {
    pushLit(n.head);
    for (const span of n.templateSpans) {
      parts.push('\u0001');
      lines.push(lineOf(span.expression));
      rest.push(span.expression);
      pushLit(span.literal);
    }
  };
  const isStringPlus = (n: ts.Expression): n is ts.BinaryExpression => isPlus(n) && writtenSql(n);
  const chain = (n: ts.Expression): void => {
    if (isStringPlus(n)) chain(n.left), chain(n.right);
    else if (isConcat(n)) [n.expression.expression, ...n.arguments].forEach(chain);
    else if (ts.isParenthesizedExpression(n) && (isStringPlus(n.expression) || isConcat(n.expression))) chain(n.expression);
    else if (ts.isStringLiteralLike(n)) pushLit(n);
    else if (ts.isTemplateExpression(n)) pushTpl(n);
    else parts.push('\u0001'), lines.push(lineOf(n)), rest.push(n);
  };
  if (isStringPlus(expr) || isConcat(expr)) chain(expr);
  else if (ts.isStringLiteralLike(expr)) pushLit(expr);
  else if (ts.isTemplateExpression(expr)) pushTpl(expr);
  else parts.push('\u0001'), lines.push(lineOf(expr)), rest.push(expr);
  return { text: parts.join(''), line: lineOf(expr), lines, splices: rest.map(spliceName), spliceNodes: rest, node: expr };
}

export function collectStrings(source: ts.SourceFile): SqlString[] {
  const strings: SqlString[] = [];
  const visit = (n: ts.Node): void => {
    if ((isPlus(n) && writtenSql(n)) || isConcat(n)) {
      const built = buildSqlString(source, n);
      strings.push(built);
      return built.spliceNodes.forEach(visit);
    }
    if (ts.isStringLiteralLike(n) || ts.isTemplateExpression(n)) strings.push(buildSqlString(source, n));
    ts.forEachChild(n, visit);
  };
  visit(source);
  return strings;
}
