// 业务数据变了（业务版本号、退货版本号）重读的调用方：版本号作为 useLoad 的第三个参数 refresh（useRecordData 是第四个），
// 不拼进 key——拼进去，一变就当换了一份，先闪读取中、旧内容也不留。读法见 use-load-refresh.test.ts（仓库里没有能跑 effect 的渲染器，核对源码）。
// 订单编辑窗同理：key 不带版本号，业务数据变了不重挂、填的不丢。页面上实际不闪、不丢见 scripts/ui-check/flow-records.mjs。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

/** 取出 name( 开头那一次调用的各个顶层参数（按括号、引号配对，不被嵌套的逗号带偏） */
function callArguments(source: string, name: string, from = 0): string[] {
  const start = source.indexOf(name + '(', from);
  assert.ok(start >= 0, '找不到 ' + name + '(');
  const args: string[] = [];
  let depth = 0,
    quote = '',
    last = start + name.length + 1;
  for (let i = last; i < source.length; i++) {
    const c = source[i];
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = '';
    } else if (c === "'" || c === '"' || c === '`') quote = c;
    else if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) {
      if (depth === 0) {
        const tail = source.slice(last, i).trim();
        if (tail) args.push(tail);
        return args;
      }
      depth--;
    } else if (c === ',' && depth === 0) {
      args.push(source.slice(last, i).trim());
      last = i + 1;
    }
  }
  throw new Error(name + '( 没有配上右括号');
}

const read = (file: string) => readFileSync(new URL('../../' + file, import.meta.url), 'utf8');

/** [文件, 调用名, 从哪段文字之后找, refresh 在第几个参数（从 0 数）, refresh 的样子, key 里不许有的字] */
const callers: [string, string, string, number, RegExp, RegExp][] = [
  ['modules/flow/web/useFlowList.ts', 'useLoad', '', 2, /^revision$/, /revision/],
  ['modules/flow/web/useWarehouseData.ts', 'useLoad', 'const main', 2, /^revision$/, /revision/],
  ['modules/flow/web/useWarehouseData.ts', 'useLoad', 'const archived', 2, /^revision$/, /revision/],
  ['modules/flow/web/FlowDocView.tsx', 'useLoad', 'function useFlowRecord', 2, /revision/i, /revision|version/i],
  ['modules/flow/web/ArrivalReturns.tsx', 'useLoad', '', 2, /^revision$/, /revision/],
  ['modules/operations/web/BatchCard.tsx', 'useLoad', '', 2, /^revision$/, /revision/],
  ['modules/overview/web/DashboardPage.tsx', 'useLoad', 'function OverviewSection', 2, /^revision$/, /revision/],
  ['modules/operations/web/MovementsPage.tsx', 'useRecordData', '', 3, /^p\.revision$/, /revision/],
  ['modules/operations/web/purchase-page-data.ts', 'useRecordData', '', 3, /^p\.revision$/, /revision/],
  ['modules/operations/web/StockPage.tsx', 'useRecordData', '', 3, /^p\.revision$/, /revision/],
  ['modules/operations/web/SuppliersPage.tsx', 'useRecordData', '', 3, /^p\.revision$/, /revision/],
  ['modules/core/web/useRelatedRecord.ts', 'useLoad', 'export function useRelatedRecord', 2, /^row\.version \+ ':' \+ revision$/, /revision|version/],
  ['modules/flow/web/ReadyToShip.tsx', 'useLoad', 'function useShipData', 2, /^revision$/, /revision/],
];
/** 搜索连着打字的列表（上表的文件|从哪段之后找）：refresh 后面再传共用的等待时长，连着改只读最后一次 */
const typedLists = new Set(['modules/flow/web/useFlowList.ts|', 'modules/flow/web/useWarehouseData.ts|const archived']);

for (const [file, name, after, index, refresh, notInKey] of callers) {
  test(file + (after ? '（' + after + '）' : '') + '：版本号当 refresh 传，不拼进 key；打字筛选的等一会儿再读', () => {
    const source = read(file);
    const args = callArguments(source, name, after ? source.indexOf(after) : 0);
    const wait = typedLists.has(file + '|' + after) ? ['RecordKit.READ_WAIT_MS'] : [];
    assert.deepEqual(args.slice(index + 1), wait, 'refresh 后面的参数（等待时长）：' + args.slice(index + 1).join(', '));
    assert.match(args[index], refresh, 'refresh 位置：' + args[index]);
    assert.doesNotMatch(args[0], notInKey, 'key 里不要再拼版本号：' + args[0]);
  });
}

test('订单、客户、产品列表：三类各用 useLoad，业务版本号当 refresh、等一会儿再读；没有自己置“在读”或清空的写法', () => {
  const source = read('modules/sales/web/useRecordLists.ts');
  const body = source.slice(source.indexOf('function useListData'));
  for (const kind of ['customers', 'products', 'orders']) {
    const args = callArguments(body, 'useLoad', body.indexOf('useLoad(keys.' + kind));
    assert.equal(args[0], 'keys.' + kind);
    assert.deepEqual(args.slice(2), ['revision', 'READ_WAIT_MS'], kind + ' 的 refresh、等待：' + args.slice(2).join(', '));
  }
  assert.match(source, /^const READ_WAIT_MS = RecordKit\.READ_WAIT_MS;/m, '等待时长用前端基础共用的那一个，不另写毫秒数');
  // key 只写读哪一份（页面、账号、查询参数），不拼业务版本号
  const keyOf = /const keyOf = [^;]*;/.exec(body)?.[0] ?? '';
  assert.match(keyOf, /JSON\.stringify\(\[page, actorId, q\[kind\]\]\)/, 'key 的写法：' + keyOf);
  assert.doesNotMatch(source, /setBusy|setLoaded|useEffect/);
});

test('订单编辑窗：key 只用记录编号，不带版本号；业务数据变了不重读开着的那条（填的内容不被冲掉，版本对不上保存时由服务端拒收）', () => {
  const source = read('modules/sales/web/RecordEditors.tsx');
  const editor = source.slice(source.indexOf('<OrderEditor'));
  const key = /key=\{(.*)\}$/m.exec(editor)?.[1] ?? '';
  assert.match(key, /editor\.value\.id/, '订单编辑窗的 key：' + key);
  assert.doesNotMatch(key, /version/, '订单编辑窗的 key 不要带版本号：' + key);
  assert.doesNotMatch(source, /\blisten\(/, '编辑窗不听“业务数据变了”去重读开着的那条');
});

test('useRecordData 把 refresh 原样传给 useLoad', () => {
  const source = read('modules/operations/web/useRecordPage.ts');
  const body = source.slice(source.indexOf('export function useRecordData'));
  assert.match(body, /refresh\?: unknown\) \{/);
  assert.deepEqual(callArguments(body, 'useLoad'), ['key', 'load', 'refresh']);
});
