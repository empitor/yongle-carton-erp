// 插座的验收测试（module-sockets 第 3–5 条，docs/架构/插座.md“插座：模块之间只经插座沟通”“验收测试”）：
// 3. 位置：每个插座值在 modules/<模块>/tests/sockets/ 有 <插座文件名>.test.ts 或 <插座文件名>-<组>.test.ts；
//    tests/sockets/ 下每份都要对得上本模块的一个插座文件（辅助文件写成 <插座文件名>-<组>.ts）。
// 4. 引用：tests/sockets/ 下的文件引本模块只经出口，内部文件一个不引（含 import type、动态加载；
//    本模块 tests/ 下 sockets/ 以外的辅助文件也算内部）。
// 5. 成员覆盖：插座类型的每个叶子成员，这个插座的验收测试合起来都从插座值点出来过。
import ts from 'typescript';
import type { Violation } from './module-baseline.js';
import { shareChecker } from './module-exports.js';
import { isEntry } from './module-map.js';
import { refsOf, scriptKind } from './module-refs.js';
import { isSocketPath } from './module-sockets-files.js';
import { accessPaths, covered, socketLeaves } from './module-sockets-members.js';
import { lineOf, type Decl, type SourceInput } from './module-sockets-names.js';

/** 一个插座值：提供方目录（modules/<模块>）、从哪个出口出去、叫什么、标注的插座类型的声明 */
export type SocketValueAt = { dir: string; exit: string; name: string; type: Decl };
type Input = SourceInput & { files: string[] };

const SEE = '（docs/架构/插座.md“插座：模块之间只经插座沟通”）';
const testsDir = (dir: string) => dir + '/tests/sockets/';
const dirOf = (f: string) => /^modules\/[^/]+/.exec(f)?.[0] ?? '';
const isSocketTest = (f: string) => /^modules\/[^/]+\/tests\/sockets\//.test(f);
/** 文件名去掉 .test.ts 或扩展名 */
export const stemOf = (f: string) => f.slice(f.lastIndexOf('/') + 1).replace(/\.test\.ts$|\.[^.]+$/, '');

/** tests/sockets/ 下的文件对上哪个插座文件名：<名>.test.ts、<名>-<组>.test.ts，辅助文件只认 <名>-<组>.ts；对上几个取最长的 */
export function socketStemFor(file: string, stems: string[]) {
  const name = stemOf(file);
  const isTest = file.endsWith('.test.ts');
  return stems.filter((s) => (isTest && name === s) || name.startsWith(s + '-')).sort((a, b) => b.length - a.length)[0];
}

/** 各模块目录的插座文件名 */
function stemsByDir(files: string[]) {
  const out = new Map<string, string[]>();
  for (const f of files.filter(isSocketPath)) out.set(dirOf(f), [...(out.get(dirOf(f)) ?? []), stemOf(f)]);
  return out;
}

/** 插座值的验收测试文件（含同名开头的辅助文件） */
const testsFor = (value: SocketValueAt, files: string[], stems: string[]) =>
  files.filter((f) => f.startsWith(testsDir(value.dir)) && socketStemFor(f, stems) === stemOf(value.type.file));

/** 第 3 条：插座值没有验收测试的、tests/sockets/ 下对不上插座文件的 */
export function testPlaceViolations(input: Input, values: SocketValueAt[], moduleOf: (f: string) => string): Violation[] {
  const stems = stemsByDir(input.files);
  const missing = values.flatMap((value) => {
    const tests = testsFor(value, input.files, stems.get(value.dir) ?? []).filter((f) => f.endsWith('.test.ts'));
    if (tests.length) return [];
    const stem = stemOf(value.type.file);
    const what = '插座值 ' + value.name + ' 没有验收测试：在 ' + testsDir(value.dir) + ' 放 ' + stem + '.test.ts 或 ' + stem + '-<组>.test.ts';
    return [{ module: moduleOf(value.type.file), file: value.type.file, line: lineOf(value.type), what: what + SEE }];
  });
  const stray = input.files.filter(isSocketTest).flatMap((f) =>
    socketStemFor(f, stems.get(dirOf(f)) ?? [])
      ? []
      : [{
        module: moduleOf(f), file: f, line: 1,
        what: '对不上本模块的插座文件：验收测试写成 <插座文件名>.test.ts 或 <插座文件名>-<组>.test.ts，辅助文件写成 <插座文件名>-<组>.ts' + SEE,
      }],
  );
  return [...missing, ...stray];
}

/** 第 4 条：验收测试引了本模块的内部文件、加载目标看不出来的 */
export function testReferenceViolations(input: Input, moduleOf: (f: string) => string): Violation[] {
  return input.files.filter(isSocketTest).flatMap((f) => {
    const own = dirOf(f) + '/';
    return refsOf(f, input.read(f)).flatMap((ref): Violation[] => {
      const v = (what: string) => [{ module: moduleOf(f), file: f, line: ref.line, what: what + SEE }];
      if (ref.how === 'path') return [];
      if (ref.unresolved !== undefined) return v('看不出加载哪个文件（' + ref.unresolved + '）：验收测试只经模块出口拿插座值，路径写成字面量');
      const target = ref.spec.startsWith('.') ? input.resolve(f, ref.spec) : ref.target;
      if (!target || !target.startsWith(own) || isEntry(target) || target.startsWith(testsDir(dirOf(f)))) return [];
      return v('引了本模块内部文件 ' + target + '：验收测试只经模块出口拿插座值，重写模块后照跑才能证明插对');
    });
  });
}

/** 第 5 条：插座类型里验收测试没从插座值点到的叶子成员，一个一条；没有验收测试的由第 3 条报 */
export function memberViolations(input: Input, values: SocketValueAt[], moduleOf: (f: string) => string): Violation[] {
  const stems = stemsByDir(input.files);
  const testsOf = new Map(values.map((value) => [value, testsFor(value, input.files, stems.get(value.dir) ?? [])]));
  // 要认的验收测试先一起解析、合用一个类型程序认绑定（一个个建太慢）
  const sources = new Map([...new Set([...testsOf.values()].flat())].map((f) =>
    [f, ts.createSourceFile(f, input.read(f), ts.ScriptTarget.Latest, true, scriptKind(f))]));
  shareChecker([...sources.values()]);
  // 验收测试都在提供方自己的 tests/sockets/ 下，根（提供方的出口）只看文件所在模块：同一个文件（几个插座共用的辅助文件）只算一遍
  const known = new Map<string, string[][]>();
  const pathsIn = (f: string) => {
    const dir = dirOf(f);
    const isRoot = (spec: string) => {
      const target = spec.startsWith('.') ? input.resolve(f, spec) : null;
      return !!target && isEntry(target) && target.startsWith(dir + '/');
    };
    const source = sources.get(f);
    const paths = known.get(f) ?? (source ? accessPaths(source, isRoot) : []);
    known.set(f, paths);
    return paths;
  };
  return values.flatMap((value) => {
    const tests = testsOf.get(value) ?? [];
    if (!tests.some((f) => f.endsWith('.test.ts'))) return [];
    const paths = tests.flatMap(pathsIn);
    return socketLeaves(value.type.node)
      .filter((leaf) => !covered(leaf, value.name, paths))
      .map((leaf) => ({
        module: moduleOf(value.type.file),
        file: value.type.file,
        line: leaf.line,
        what: '插座 ' + [value.name, ...leaf.path].join('.') + ' 验收测试里没点到：在 ' + testsDir(value.dir) + ' 的验收测试里从 ' +
          value.name + ' 点出来测' + SEE,
      }));
  });
}
