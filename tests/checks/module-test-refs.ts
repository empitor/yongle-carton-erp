// 模块业务测试和夹具的引用归属。自己的内部实现随模块一起搬，跨模块使用对外出口。
import { readFileSync } from 'node:fs';
import type { Violation } from './module-baseline.js';
import { finalModuleOf, finalModules, isEntry } from './module-map.js';
import { refsOf, testFiles, type Ref } from './module-refs.js';

const moduleTest = /^(modules\/[^/]+)\/tests\//;
/** 结构、发布和串行验收由各自的检查核对，会主动读取源码、运行时装配或打包内容。 */
export const isBusinessTestSource = (file: string) => !/^tests\/(?:checks|release|serial)\//.test(file);

/** 测试目录与生产目录用同一张模块表认主人。 */
export const testOwner = (file: string) => {
  const root = moduleTest.exec(file)?.[1];
  return root ? finalModuleOf(root + '/server/')?.name : undefined;
};

/** 模块引用都在现行模块表里；实际按目标归属分类，引用类型也检查。 */
export const isCodeLoad = (ref: Ref) => ref.how === 'import' || ref.how === 'import()' || ref.how === 'require';

function referencedModule(ref: Ref) {
  const target = ref.target;
  return target?.startsWith('modules/') || target?.startsWith('shared/business-management/')
    ? finalModuleOf(target)?.name
    : undefined;
}

/** 持久化断言的共享夹具用生成的行结构；这份数据出口由所有模块生成同样的形式。 */
const isGeneratedRowFixture = (file: string, target: string) =>
  file === 'tests/support/table-rows.ts' && /^modules\/[^/]+\/schema\/rows\.ts$/.test(target);

const modulePathHints = finalModules.flatMap(({ name, paths }) => paths
  .flatMap((path) => path === 'shared/business-management/' ? [path] : /^modules\/[^/]+\//.exec(path)?.[0] ?? [])
  .map((path) => {
    const [, directory] = path.split('/');
    return { name, path, segment: new RegExp(`(?:^|[^\\w-])${directory}(?:[^\\w-]|$)`) };
  }));

/** 动态相对路径还可能把 modules/ 和模块目录分别写在两段里。 */
const mentionsPath = (text: string, { path, segment }: (typeof modulePathHints)[number]) =>
  text.includes(path) || (path.startsWith('modules/') && text.includes('modules/') && segment.test(text));

function unresolvedEntries(file: string, line: number, expression: string, source: string, owner?: string) {
  const mentioned = modulePathHints.filter((hint) => mentionsPath(expression, hint));
  const candidates = mentioned.length ? mentioned : modulePathHints.filter((hint) => mentionsPath(source, hint));
  return [...new Set(candidates.map(({ name }) => name).filter((name) => name !== owner))]
    .map((module) => ({ module, file, line, what: '动态引用无法解析 ' + expression }));
}

export function testEntryViolations(file: string, references: readonly Ref[] = refsOf(file), source = ''): Violation[] {
  const owner = testOwner(file);
  return references.flatMap((ref) => {
    if (!isCodeLoad(ref)) return [];
    if (ref.unresolved) return unresolvedEntries(file, ref.line, ref.unresolved, source, owner);
    const target = ref.target;
    const module = referencedModule(ref);
    if (!target || !module || module === owner || isEntry(target) || isGeneratedRowFixture(file, target)) return [];
    return [{ module, file, line: ref.line, what: '直接引用内部文件 ' + target }];
  });
}

export const projectTestEntryViolations = () => testFiles.filter(isBusinessTestSource).flatMap((file) => {
  const refs = refsOf(file);
  return testEntryViolations(file, refs, refs.some((ref) => ref.unresolved) ? readFileSync(file, 'utf8') : '');
});
