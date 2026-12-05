// 文档里点到的项目文件要真的存在：docs/ 下的 .md、AGENTS.md、技能、子智能体定义和外壳文档（apps/<外壳>/docs/）里
// ① 反引号写的按目录的路径（第一段是项目根目录下真有的名字，如 modules/、tests/、apps/、docs/；外壳文档先按外壳目录算）；
// ② 反引号光写的文件名或后半截路径（`doc-files.ts`、`chat/external-content.ts`），仓库里要有这么个文件；
// ③ “`文件` 的 `名字`”（或“里的”，几个名字用、和连写），名字要真在那份文件里（跟着 export * 转出去的找）；
// ④ Markdown 相对链接 [文字](….md) 指到的文档。文档只写现状，删掉的、搬走的、改名的不该再留在文档里。
// 现成的链接检查工具只管 Markdown 链接，不管反引号里的路径和名字，所以一起自己查。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { docFiles } from './doc-files.js';
import { isFile, isName, locate, mentions } from './doc-refs.js';

/** 本来就不是项目里的文件和原因：运行时、打包时才在别处生成的。建出来了、文档不提了就删掉 */
const notFiles: Record<string, string> = {
  'rollback.json': '补丁时写在服务器补丁目录里的回滚副本',
  'manifest.json': '备份清单、安卓版本清单，备份或发布时生成',
  'latest.json': 'Windows 客户端的版本清单，发布时生成',
  'batch.json': '安卓分享缓存里一批文件的清单，运行时生成',
  '维护命令行.cmd': '打包时由 scripts/package-release.mjs 写进安装目录',
};
/** .gitignore 挡着、不进仓库的文件（开发机上可能就有，所以不查“建出来了”）。文档不提了就删掉 */
const ignoredFiles: Record<string, string> = {
  'keystore.properties': '安卓签名口令文件',
  'signing.properties': '安卓签名口令文件',
};
const listed = (token: string) => Boolean(notFiles[token] ?? ignoredFiles[token]);

const docs = docFiles();
const texts = new Map(docs.map((d) => [d, readFileSync(d, 'utf8')]));
const read = (doc: string) => texts.get(doc) ?? '';
const token = /`([^`\s]+)`/g;
/** “`文件` 的 `名字`”：文件后面跟“的”或“里的”，再跟一个或几个用、和连写的名字 */
const fileAndNames = /`([^`\s]+)`\s*(?:的|里的)\s*((?:`[^`\s]+`(?:\s*(?:、|和)\s*)?)+)/g;
/** Markdown 相对链接：[文字](路径.md) 或带 #锚点 的，外网地址不算 */
const linkPattern = /\]\(((?![a-z]+:)[^)\s#]+\.md)(?:#[^)\s]*)?\)/g;
const lineOf = (text: string, index = 0) => text.slice(0, index).split('\n').length;

function missingFiles(kind: 'path' | 'file') {
  const missing: string[] = [];
  for (const doc of docs) {
    const text = read(doc);
    for (const m of text.matchAll(token)) {
      const found = locate(m[1], doc);
      if (found?.kind === kind && !found.found.length && !listed(m[1]))
        missing.push(`${doc}:${lineOf(text, m.index)} ${m[1]}`);
    }
  }
  return missing;
}

test('文档里反引号写的项目路径都存在（行号、锚点不算；带 * < > { } 的是写法示意，不查）', () => {
  assert.deepEqual(missingFiles('path'), [], '文档里写了这些路径，但文件已经不在：改成现在的位置，或把这句删掉');
});

test('文档里光写的文件名、后半截路径，仓库里有这个文件', () => {
  assert.deepEqual(missingFiles('file'), [], '仓库里找不到这些文件：改成现在的文件名，或把这句删掉');
});

test('文档里“`文件` 的 `名字`”，名字真在那份文件里', () => {
  const missing: string[] = [];
  for (const doc of docs) {
    const text = read(doc);
    for (const m of text.matchAll(fileAndNames)) {
      const files = (locate(m[1], doc)?.found ?? []).filter(isFile);
      if (!files.length) continue;
      for (const n of m[2].matchAll(/`([^`]+)`/g))
        if (isName(n[1]) && !mentions(files, n[1]))
          missing.push(`${doc}:${lineOf(text, m.index)} ${m[1]} 的 ${n[1]}（找的是 ${files.join('、')}）`);
    }
  }
  assert.deepEqual(missing, [], '这些名字在那份文件里找不到：改成现在的名字或所在的文件，或把这句删掉');
});

test('文档里的 Markdown 相对链接指到的文档都在（按这份文档所在的目录算）', () => {
  const missing: string[] = [];
  for (const doc of docs) {
    const text = read(doc);
    for (const m of text.matchAll(linkPattern)) {
      const target = posix.normalize(posix.join(posix.dirname(doc), decodeURI(m[1])));
      if (!existsSync(target)) missing.push(`${doc}:${lineOf(text, m.index)} ${m[1]}（找的是 ${target}）`);
    }
  }
  assert.deepEqual(missing, [], '这些链接指的文档已经不在：改成现在的文档，或把链接删掉');
});

test('名单里的文件还出现在文档里、notFiles 的也确实还找不到（建出来了、不提了就删掉）', () => {
  const using = (p: string) => docs.filter((d) => read(d).includes('`' + p + '`'));
  const stale = [
    ...Object.keys(notFiles).filter((p) => !using(p).length || using(p).some((d) => locate(p, d)?.found.length)),
    ...Object.keys(ignoredFiles).filter((p) => !using(p).length),
  ];
  assert.deepEqual(
    stale.map((p) => p + '：文档里不再提或文件已经建出来了，从名单里删掉'),
    [],
  );
});
