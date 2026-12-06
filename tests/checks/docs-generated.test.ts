// docs/生成/ 下的文档由 npm run docs:gen 从代码生成（每份从哪来见 scripts/docs-gen/generated-docs.ts）：
// 这里重新生成一遍，和仓库里的逐字比（换行按 LF 算，和检出方式无关）。对不上就是改了建表注释、配置库规格、模块表却没重新生成，
// 或者有人手改了生成的文档。只在内存里建库，不碰数据文件。
// 出口表要解析全部源码算每个出口被谁用（约 2 秒）、接口表要为服务端建类型程序展开接口表（约 2.5 秒）、页面表要扫服务端和共用层源码（约 0.15 秒），
// 各单独一条比，别的几份照旧在一条里比。
// 另查模块表的服务端、共用、前端三节合起来正好是 module-map.ts 的全部模块（分节判断跟不上目录时不会悄悄变空）。
// 另查 docs/生成/ 下只有登记了的那几份：这个目录不算字数、不比对没登记的，手写的文档、生成器删掉一份后留下的旧文件都不许放这里。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { API_DOC } from '../../scripts/docs-gen/api-doc.js';
import { EXPORT_DOC } from '../../scripts/docs-gen/export-doc.js';
import { generatedDocs } from '../../scripts/docs-gen/generated-docs.js';
import { MODULE_DOC } from '../../scripts/docs-gen/module-doc.js';
import { PAGE_DOC } from '../../scripts/docs-gen/page-doc.js';
import { modules } from './module-map.js';

const GENERATED_DIR = 'docs/生成';

/** 两份文字从第几行起不一样（行号从 1 起） */
function firstDifference(a: string, b: string) {
  const left = a.split('\n');
  const right = b.split('\n');
  const line = left.findIndex((text, i) => text !== right[i]);
  return (line < 0 ? left.length : line) + 1;
}

/** 这几份里和代码重新生成的对不上的 */
function stale(docs: ReturnType<typeof generatedDocs>) {
  return docs.flatMap((doc) => {
    if (!existsSync(doc.path)) return [doc.path + '：还没生成'];
    const saved = readFileSync(doc.path, 'utf8').replace(/\r\n/g, '\n');
    const text = doc.text();
    return saved === text ? [] : [`${doc.path}：从第 ${firstDifference(saved, text)} 行起对不上`];
  });
}
const STALE =
  '生成的文档和代码对不上：跑 npm run docs:gen 重新生成再一起提交。不要手改生成的文档，要改说明就改代码里的注释或说明字段';

/** 慢的几份单独一条比 */
const SLOW = [EXPORT_DOC, API_DOC, PAGE_DOC];

test('docs/生成/ 下的文档和代码重新生成的一字不差', () => {
  assert.deepEqual(stale(generatedDocs().filter((doc) => !SLOW.includes(doc.path))), [], STALE);
});

test('docs/生成/出口表.md 和代码重新生成的一字不差', () => {
  assert.deepEqual(stale(generatedDocs().filter((doc) => doc.path === EXPORT_DOC)), [], STALE);
});

test('docs/生成/接口表.md 和代码重新生成的一字不差', () => {
  assert.deepEqual(stale(generatedDocs().filter((doc) => doc.path === API_DOC)), [], STALE);
});

test('docs/生成/页面表.md 和代码重新生成的一字不差', () => {
  assert.deepEqual(stale(generatedDocs().filter((doc) => doc.path === PAGE_DOC)), [], STALE);
});

test('模块表的服务端、共用、前端三节合起来正好是 module-map.ts 登记的全部模块，一个不漏', () => {
  // 只比“和生成结果一致”的话，分节的判断跟不上目录搬家时三节一起变空也不报
  const text = readFileSync(MODULE_DOC, 'utf8').replace(/\r\n/g, '\n');
  const sections = text.slice(text.indexOf('\n## 服务端\n'), text.indexOf('\n## 模块里的分层\n'));
  const listed = sections
    .split('\n')
    .filter((line) => line.startsWith('| ') && !line.startsWith('| 模块 |'))
    .map((line) => line.split('|')[1].trim());
  assert.deepEqual(
    listed.sort(),
    modules.map((rule) => rule.name).sort(),
    '模块表三节漏了或多了模块：看 scripts/docs-gen/module-doc.ts 的 side 能不能认出这个模块第一个目录的位置，改完跑 npm run docs:gen',
  );
});

test('docs/生成/ 下的文件和 generated-docs.ts 登记的一份不多一份不少', () => {
  const registered = generatedDocs().map((doc) => doc.path).sort();
  const present = readdirSync(GENERATED_DIR, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => `${entry.parentPath}/${entry.name}`.replaceAll('\\', '/'))
    .sort();
  assert.deepEqual(
    present,
    registered,
    'docs/生成/ 只放 scripts/docs-gen/generated-docs.ts 登记的生成文档：手写的挪到对应门类，生成器不再生成的旧文件删掉，新加的生成文档先登记',
  );
});
