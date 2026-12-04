import { rows } from '../../../tests/support/table-rows.js';
// 财务事件从快照取出来的几列（往来单位、单号、理论金额、缺税率）和单据明细子表 fin_event_lines
// 只由 modules/finance/server/events/event-columns.ts 和快照一起写：别的文件的 SQL 不许写 snapshot、这几列和明细；
// 各种写法造出来的事件、第 21 步和明细那一步升级回填的旧事件，列都等于 eventColumns(快照)、明细都等于 eventLines(快照)；
// 财务服务端的 SQL 不再拆快照里的明细（$.doc.lines、$.money.lines），按订单、产品、采购明细查读子表。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import ts from 'typescript';
import { z } from 'zod';
import { Store, count, many, registries } from '../../core/server/index.js';
import '../schema/upgrade-events.js';
import { EVENT_LINES_VERSION } from '../schema/upgrade-event-lines.js';
import { eventColumns, eventLines } from '../server/events/event-columns.js';
import { FinanceEventHandling } from '../server/events/event-handling.js';
import { FinanceEventVouchers } from '../server/events/event-voucher.js';
import { FinanceEvents } from '../server/events/events.js';
import { readSnapshot } from '../server/events/source-snapshot.js';
import {
  deliveryDoc, arrivalDoc, event, maker, newSettings, physical, postDrafts, setDoc,
} from '../../../tests/finance/finance-fixture.js';
import { businessChanges } from '../../../tests/support/business-changes-fixture.js';
import { all, isServerPath } from '../../../tests/checks/module-refs.js';

const OWNER = 'modules/finance/server/events/event-columns.ts';
/** 用 SQL 从历史快照回填的升级步骤：下面另有测试和 eventColumns、eventLines 对照 */
const migrations = ['modules/finance/schema/upgrade-events.ts', 'modules/finance/schema/upgrade-event-lines.ts'];
/** 快照和从快照取出来的列 */
const guarded = new Set(['snapshot', 'party_kind', 'party_id', 'party_name', 'source_number', 'theoretical_cents', 'missing_tax']);
/** 表名：可带库名前缀（main.），可带引号、方括号、反引号 */
const tableName = (name: string) => String.raw`(?:["\x60\[]?\w+["\x60\]]?\s*\.\s*)?["\x60\[]?${name}(?!\w)["\x60\]]?`;
const table = tableName('fin_events'),
  linesTable = tableName('fin_event_lines');
/** 新记事件（快照必填，记一条就是写快照）：INSERT [OR …] INTO、REPLACE INTO */
const insertInto = (t: string) => new RegExp(String.raw`\b(?:INSERT|REPLACE)\b(?:\s+OR\s+\w+)?\s+INTO\s+${t}`, 'i');
const insert = insertInto(table);
/** UPDATE [OR …] 表 [[AS] 别名] SET：取 SET 后面的文字 */
const updateOf = (t: string, flags: string) =>
  new RegExp(String.raw`\bUPDATE\s+(?:OR\s+\w+\s+)?${t}(?:\s+(?:AS\s+)?\w+)?\s+SET\b`, flags);
const update = updateOf(table, 'gi');
/** 明细子表：新记、改、删（正则先建好，每段 SQL 只拿来比） */
const insertLines = insertInto(linesTable),
  updateLines = updateOf(linesTable, 'i'),
  deleteLines = new RegExp(String.raw`\bDELETE\s+FROM\s+${linesTable}`, 'i');
const deletesLines = (sql: string) => deleteLines.test(sql);
/** 明细子表整张都是从快照取出来的：新记、改哪一列、删都算写 */
const writesLines = (sql: string) => insertLines.test(sql) || updateLines.test(sql) || deletesLines(sql);
/** 初始化：和 fin_events 一起整张清空明细，只许删、不许别的写法 */
const RESET = 'modules/finance/server/reset.ts';

/** SET 后面按顶层逗号分开的每一段，到顶层的 WHERE、FROM、RETURNING 为止（括号里的子查询、引号里的文字不算） */
function setParts(rest: string) {
  const parts: string[] = [];
  let depth = 0,
    quote = '',
    start = 0,
    i = 0;
  for (; i < rest.length; i++) {
    const ch = rest[i];
    if (quote) quote = ch === quote ? '' : quote;
    else if (ch === "'" || ch === '"') quote = ch;
    else if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (depth === 0 && ch === ',') {
      parts.push(rest.slice(start, i));
      start = i + 1;
    } else if (depth === 0 && /^(?:WHERE|FROM|RETURNING)\b/i.test(rest.slice(i)) && /\W/.test(rest[i - 1] ?? ' ')) break;
  }
  return [...parts, rest.slice(start, i)];
}
/** 一段 SET 赋值左边的列名（含 (a,b)=(…) 的写法），去掉别名前缀和引号 */
const assigned = (part: string) =>
  (part.split('=')[0] ?? '')
    .replace(/[()"\x60[\]]/g, ' ')
    .split(',')
    .map((name) => name.trim().split('.').at(-1) ?? '')
    .filter(Boolean);
/** 一段 SQL 写不写快照、那几列或明细子表 */
function writesGuarded(sql: string) {
  if (insert.test(sql) || writesLines(sql)) return true;
  return [...sql.matchAll(update)].some((m) =>
    setParts(sql.slice((m.index ?? 0) + m[0].length)).some((part) => assigned(part).some((name) => guarded.has(name.toLowerCase()))),
  );
}

/** 节点能拼出的 SQL 文字：字符串、模板（插值算一个 ?）、字符串用 + 拼起来的整段；别的写法是 null */
function sqlText(n: ts.Node): string | null {
  if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return n.text;
  if (ts.isTemplateExpression(n)) return n.head.text + n.templateSpans.map((s) => '?' + s.literal.text).join('');
  if (ts.isParenthesizedExpression(n)) return sqlText(n.expression);
  if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = sqlText(n.left),
      right = sqlText(n.right);
    return left === null && right === null ? null : (left ?? '?') + (right ?? '?');
  }
  return null;
}

/** 一个文件里 SQL 文字（拼接的按整段看，不看注释）满足 matches 的语句所在的行 */
function sqlLines(file: string, text: string, matches: (sql: string) => boolean) {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found: number[] = [];
  const visit = (n: ts.Node) => {
    const sql = sqlText(n);
    if (sql !== null) {
      if (matches(sql)) found.push(sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1);
      return;
    }
    n.forEachChild(visit);
  };
  visit(sf);
  return found;
}

/** 一个文件里写快照、这些列或明细子表的语句所在的行（matches 默认是全部写法） */
function snapshotWrites(file: string, text = readFileSync(file, 'utf8'), matches = writesGuarded) {
  return text.includes('fin_event') ? sqlLines(file, text, matches) : [];
}

test('财务事件的快照、从快照取出来的几列和明细子表只由 event-columns.ts 写（初始化只许整张删明细）', () => {
  const files = all.filter((f) => isServerPath(f) && f.endsWith('.ts') && !migrations.includes(f) && f !== OWNER);
  const exceptDelete = (sql: string) => writesGuarded(sql) && !deletesLines(sql);
  const bad = files.flatMap((file) =>
    snapshotWrites(file, undefined, file === RESET ? exceptDelete : writesGuarded).map(
      (line) =>
        `${file}:${line} 在 SQL 里写了 fin_events 的快照、从快照取出来的列或明细 fin_event_lines：` +
        `改成调 ${OWNER} 的 insertEvent、updateEventSnapshot，列、明细和快照由 eventColumns、eventLines 一起算、一起写`,
    ),
  );
  assert.deepEqual(bad, []);
  assert.equal(snapshotWrites(OWNER).length, 4, 'event-columns.ts 里新记、换快照、删明细和写明细四句都认得出来');
  assert.equal(snapshotWrites(RESET, undefined, deletesLines).length, 1, '初始化清明细那一句认得出来');
});

test('写快照的取法：各种写法的新记事件、给快照或几列赋值都认得出来，只改状态的、WHERE 里比较的不算', () => {
  const probe = writesGuarded;
  assert.equal(probe('UPDATE fin_events SET status=?,snapshot=? WHERE id=?'), true);
  assert.equal(probe('UPDATE OR IGNORE fin_events SET snapshot=? WHERE id=?'), true, 'UPDATE OR …');
  assert.equal(probe('UPDATE fin_events AS e SET party_name=? WHERE e.id=?'), true, '带 AS 的别名');
  assert.equal(probe('UPDATE fin_events e SET e.source_number=? WHERE e.id=?'), true, '不带 AS 的别名、别名前缀');
  assert.equal(probe('UPDATE main.fin_events SET missing_tax=1'), true, '库名前缀');
  assert.equal(probe('UPDATE "fin_events" SET theoretical_cents=NULL'), true, '带引号的表名');
  assert.equal(probe('UPDATE fin_events SET (status,party_id)=(?,?) WHERE id=?'), true, '一次给几列赋值');
  assert.equal(probe('INSERT INTO "fin_events"(source_kind) VALUES(?)'), true, 'INSERT 带引号的表名');
  assert.equal(probe('INSERT OR REPLACE INTO main.fin_events(source_kind) VALUES(?)'), true, 'INSERT OR …、库名前缀');
  assert.equal(probe('REPLACE INTO fin_events(source_kind) VALUES(?)'), true, 'REPLACE INTO');
  assert.equal(probe('UPDATE fin_events SET status=? WHERE party_id=? AND snapshot IS NOT NULL'), false, 'WHERE 里比较的不算');
  assert.equal(probe("UPDATE fin_events SET problem=(SELECT x FROM y WHERE party_id=1),status='a' WHERE id=?"), false, '子查询里的不算');
  assert.equal(probe("UPDATE fin_events SET status='corrected',version=version+1 WHERE id=?"), false);
  assert.equal(probe('UPDATE fin_events_x SET snapshot=?'), false, '别的表');
  assert.equal(probe('SELECT snapshot FROM fin_events'), false);
  assert.equal(probe('INSERT INTO fin_event_lines(event_id,line_index) VALUES(?,?)'), true, '新记明细');
  assert.equal(probe('INSERT OR IGNORE INTO main."fin_event_lines"(event_id) VALUES(?)'), true, '明细：INSERT OR …、库名前缀、引号');
  assert.equal(probe('REPLACE INTO fin_event_lines(event_id) VALUES(?)'), true, '明细：REPLACE INTO');
  assert.equal(probe('UPDATE fin_event_lines AS l SET net_cents=? WHERE l.event_id=?'), true, '明细：改哪一列都算');
  assert.equal(probe('SELECT order_id FROM fin_event_lines WHERE event_id=?'), false, '读明细的不算');
  assert.equal(probe('INSERT INTO fin_event_lines_x(event_id) VALUES(?)'), false, '明细：别的表');
  assert.equal(probe('DELETE FROM fin_event_lines WHERE event_id=?'), true, '删明细');
  assert.equal(probe('DELETE FROM main."fin_event_lines"'), true, '删明细：库名前缀、引号');
  assert.equal(probe('DELETE FROM fin_event_lines_x WHERE event_id=?'), false, '删明细：别的表');
  assert.equal(probe('DELETE FROM fin_events WHERE id=?'), false, '删事件本身不在这里管');
  const text = `declare const db: any, n: string;
db.prepare('UPDATE fin_events SET status=?,' + 'snapshot=? WHERE id=?');
db.prepare(\`INSERT INTO fin_events(source_kind,\${n}) VALUES(?)\`);
db.prepare('UPDATE fin_events SET status=? ' + n + ' WHERE id=?');
// INSERT INTO fin_events 只写在注释里的不算
db.prepare('INSERT INTO fin_event_lines(event_id,' + n + ') VALUES(?)');`;
  assert.deepEqual(snapshotWrites('modules/finance/server/__probe__.ts', text), [2, 3, 6], '拼接的按整段看');
});

/** 库里每条事件：从快照算出来的几列和存着的列 */
function columnsOfAll(db: DatabaseSync) {
  return many(db, rows.fin_events, 'SELECT * FROM fin_events ORDER BY id').map((row) => {
    const { snapshot: _text, ...expected } = eventColumns(readSnapshot(row));
    const { party_kind, party_id, party_name, source_number, theoretical_cents, missing_tax } = row;
    return { row, expected, stored: { party_kind, party_id, party_name, source_number, theoretical_cents, missing_tax } };
  });
}

/** 库里每条事件：从快照取出来的明细和存着的明细（按行号）；另核对明细没有挂在不存在的事件上 */
function linesOfAll(db: DatabaseSync) {
  const storedLine = rows.fin_event_lines.omit({ event_id: true });
  const checked = many(db, rows.fin_events, 'SELECT * FROM fin_events ORDER BY id').map((row) => ({
    row,
    expected: eventLines(readSnapshot(row)),
    stored: many(db, storedLine, 'SELECT * FROM fin_event_lines WHERE event_id=? ORDER BY line_index', row.id),
  }));
  const total = count(db, 'SELECT count(*) FROM fin_event_lines');
  assert.equal(total, checked.reduce((n, c) => n + c.stored.length, 0), '明细都挂在事件上');
  return checked;
}

test('各种写法造出来的事件，列都等于 eventColumns(快照)、明细都等于 eventLines(快照)：同步、补税率、改单接手上一条、红字冲销并重做、已撤销没入账、启用前', () => {
  const s = new Store(':memory:');
  try {
    newSettings(s);
    const events = new FinanceEvents(s),
      handling = new FinanceEventHandling(s);
    physical(s, 1, 'delivery', '2026-01-10', deliveryDoc('10'));
    physical(s, 2, 'delivery', '2026-01-11', deliveryDoc('3', { taxed: false }));
    physical(s, 3, 'arrival', '2026-01-12', arrivalDoc('5'));
    physical(s, 4, 'delivery', '2025-12-20', deliveryDoc('1'));
    // 两行的送货单（第二行另一张订单、另一个产品），两行的到货单（一行挂采购明细、一行没挂）
    const two = deliveryDoc('2');
    physical(s, 5, 'delivery', '2026-01-13', {
      ...two,
      lines: [...two.lines, { ...two.lines[0], quantity: '4', orderId: 2, orderLineId: 3, productId: 2 }],
    });
    const mixed = arrivalDoc('6', { line: { purchaseLineId: 9 } });
    physical(s, 7, 'arrival', '2026-01-14', { ...mixed, lines: [...mixed.lines, arrivalDoc('2').lines[0]] });
    // 没入过账就撤销的送货单：记成已更正，快照没有金额
    physical(s, 6, 'delivery', '2026-01-15', deliveryDoc('1'));
    events.sync(maker);
    businessChanges(s, maker).reverse(6);
    events.sync(maker);
    // 缺税率的补上（换快照）
    const pending = event(s, 2);
    assert.equal(pending.missing_tax, 1);
    handling.resolve(maker, pending.id, {
      version: pending.version,
      requestId: 'resolve',
      lines: [{ exact: '300.0000', mode: '未税', rate: '13%' }],
    });
    // 入过账的送货单改了数量：新的一条接手上一条（有差异），红字冲销并重做（换快照）
    new FinanceEventVouchers(s).generate(maker, event(s, 1).id, { version: 1, requestId: 'generate' });
    postDrafts(s);
    setDoc(s, 1, '$.lines[0].quantity', '12');
    events.sync(maker);
    const diff = event(s, 1);
    assert.equal(diff.status, 'difference');
    handling.correct(maker, diff.id, { version: diff.version, date: '2026-01-20', requestId: 'correct', reason: '虚构改单' });

    const checked = columnsOfAll(s.db);
    for (const { row, expected, stored } of checked) assert.deepEqual(stored, expected, `事件 ${row.id} 的列和快照对不上`);
    // 造出来的确实覆盖了每一种
    assert.ok(checked.some(({ row }) => row.party_kind === 'customer' && row.source_number === 'FICT-1'));
    assert.ok(checked.some(({ row }) => row.party_kind === 'supplier' && row.party_id === '1' && row.theoretical_cents !== null));
    assert.ok(checked.some(({ row }) => row.status === 'before_opening' && row.party_kind === null && row.missing_tax === 0));
    assert.equal(event(s, 2).missing_tax, 0, '补完税率不再缺');
    const redone = event(s, 1);
    assert.equal(redone.status, 'generated');
    assert.notEqual(redone.previous_event_id, null, '改单后的那条记着它接手的上一条');
    assert.equal(redone.document_cents, 120000, '同步时按单据现在的内容算的金额');

    const lines = linesOfAll(s.db);
    for (const { row, expected, stored } of lines) assert.deepEqual(stored, expected, `事件 ${row.id} 的明细和快照对不上`);
    const flat = lines.flatMap(({ row, stored }) => stored.map((line) => ({ row, line })));
    // 造出来的确实覆盖了每一种
    assert.ok(flat.some(({ row, line }) => row.source_id === '5' && line.line_index === 1 && line.order_id === 2 && line.product_id === 2));
    assert.ok(flat.some(({ row, line }) => row.source_id === '2' && line.net_cents === 30000), '补完税率有了金额');
    assert.ok(flat.some(({ row, line }) => row.id === redone.id && line.net_cents === 120000), '重做的那条按新数量');
    assert.ok(flat.some(({ row, line }) => row.source_id === '7' && line.purchase_line_id === 9 && line.net_cents !== null));
    assert.ok(flat.some(({ row, line }) => row.source_id === '7' && line.line_index === 1 && line.purchase_line_id === null));
    assert.ok(flat.some(({ row, line }) => row.source_id === '6' && row.status === 'corrected' && line.net_cents === null && line.order_id === 1));
    assert.ok(lines.some(({ row, stored }) => row.status === 'before_opening' && stored.length === 0), '启用前的 {} 没有明细');
  } finally {
    s.close();
  }
});

/** 第 21 步数据样例里升级前的事件行 */
const sampleRows = z.object({
  before: z.object({ fin_events: z.array(z.record(z.string(), z.union([z.string(), z.number(), z.null()]))) }),
});

test('第 21 步回填的旧事件，从快照取出来的列也都等于 eventColumns(快照)：升级回填和程序新写同一个取法', () => {
  const before = sampleRows.parse(JSON.parse(readFileSync('tests/fixtures/upgrade-samples/v21.json', 'utf8'))).before.fin_events;
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(readFileSync('tests/fixtures/schema-v20.sql', 'utf8'));
    for (const row of before) {
      const cols = Object.keys(row);
      db.prepare(`INSERT INTO fin_events(${cols.join(',')}) VALUES(${cols.map(() => '?').join(',')})`).run(...cols.map((c) => row[c]));
    }
    registries.schemaDefinitions.step(21).up(db);
    const checked = columnsOfAll(db);
    assert.equal(checked.length, before.length);
    for (const { row, expected, stored } of checked) assert.deepEqual(stored, expected, `回填的事件 ${row.id} 的列和快照对不上`);
  } finally {
    db.close();
  }
});

test('明细那一步回填的旧事件，明细都等于 eventLines(快照)：升级回填和程序新写同一个取法；doc.lines 不是数组的快照没有明细', () => {
  const sample = `tests/fixtures/upgrade-samples/v${EVENT_LINES_VERSION}.json`;
  const before = sampleRows.parse(JSON.parse(readFileSync(sample, 'utf8'))).before.fin_events;
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(readFileSync('tests/fixtures/schema-v20.sql', 'utf8'));
    // 明细那一步只读 fin_events，它的结构在第 21 步以后没再变
    registries.schemaDefinitions.step(21).up(db);
    for (const row of before) {
      const cols = Object.keys(row);
      db.prepare(`INSERT INTO fin_events(${cols.join(',')}) VALUES(${cols.map(() => '?').join(',')})`).run(...cols.map((c) => row[c]));
    }
    const unreadable = 99;
    db.prepare(
      `INSERT INTO fin_events(id,source_kind,source_id,event_type,source_version,source_hash,date,status,snapshot)
      VALUES(?,'delivery','99','delivery.confirmed',1,'fict-hash-99','2026-01-20','ready','{"doc":5}')`,
    ).run(unreadable);
    registries.schemaDefinitions.step(EVENT_LINES_VERSION).up(db);
    assert.equal(count(db, 'SELECT count(*) FROM fin_event_lines WHERE event_id=?', unreadable), 0, 'doc.lines 不是数组的快照没有明细');
    db.prepare('DELETE FROM fin_events WHERE id=?').run(unreadable);
    const checked = linesOfAll(db);
    assert.equal(checked.length, before.length);
    for (const { row, expected, stored } of checked) assert.deepEqual(stored, expected, `回填的事件 ${row.id} 的明细和快照对不上`);
    assert.ok(checked.some(({ stored }) => stored.length > 1), '样例里有多行的单据');
  } finally {
    db.close();
  }
});

/** 拆快照明细的 SQL：json_each、json_tree 展开 $.doc.lines 或 $.money.lines，或按下标取其中一行 */
const splitsSnapshotLines = (sql: string) =>
  /json_(?:each|tree)\s*\([^)]*\$\.(?:doc|money)\.lines/i.test(sql) || /\$\.(?:doc|money)\.lines\s*\[/i.test(sql);

test('财务服务端的 SQL 不再拆事件快照里的明细：按订单、产品、采购明细查，取逐行金额，读 fin_event_lines', () => {
  const files = all.filter((f) => f.startsWith('modules/finance/server/') && f.endsWith('.ts'));
  // 没写 .lines 的文件不用解析
  const texts = files.map((file) => ({ file, text: readFileSync(file, 'utf8') })).filter(({ text }) => text.includes('.lines'));
  const bad = texts.flatMap(({ file, text }) =>
    sqlLines(file, text, splitsSnapshotLines).map(
      (line) => `${file}:${line} 在 SQL 里拆了事件快照的明细：改读 fin_event_lines（event-columns.ts 的 eventLines 和快照一起写）`,
    ),
  );
  assert.deepEqual(bad, []);
  assert.equal(splitsSnapshotLines("SELECT 1 FROM json_each(e.snapshot,'$.doc.lines') l"), true);
  assert.equal(splitsSnapshotLines("json_extract(e.snapshot,'$.money.lines['||l.key||'].net')"), true);
  assert.equal(splitsSnapshotLines("json_extract(e.snapshot,'$.doc.lines') AS source_lines"), false, '整段取出来给页面显示的不算');
});
