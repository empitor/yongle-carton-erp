// 共用层放什么的判定（检查在 module-shared-sides.test.ts，规则见 docs/架构/插座.md“共用层放什么”）。
// - shared-one-side：各模块 shared/ 出口（含 modules/core/shared/）的每个名字只有服务端用或只有前端用的报；出口以外的
//   共用层文件里的名字也一样按名字报，没有导出名字、只靠加载时执行的文件只有一端引（算上经共用层别的文件转引的）的一份一条。服务端 = modules/*/server|schema/ 和 server/；
//   前端 = modules/*/web/ 和 src/；测试、脚本不算。插座合同（登记在 socketContracts）不报，登记了却不合条件的报过期。
// - core-shared-owner：modules/core/shared/ 出口的名字，基础以外只有一家在用的报（按终态模块算家，装配不算）；
//   确实是只有一家在用的全站标准登记在 coreStandards 写理由。
// 谁用了哪些名字复用 module-exports.ts 的 exitUses（目标是全部共用层文件：经出口、同模块内部路径都算；export … from 转手不算用，
// 看不出取了什么的按取了全部算），名字顺着转手找到声明（module-sockets-names.ts 的 exported），同一个声明合在一起算。
// 共用层文件 G 用了名字 N：G 被谁用、被谁加载（哪一端、哪一家），N 也算谁的。按文件近似、只会多算不会少算（宁可漏报不误报），
// 反复传到没有新的为止，有循环也停得下。
import ts from 'typescript';
import type { Violation } from './module-baseline.js';
import { exitNames, exitUses, isExit, MAY_COMPUTE } from './module-exports.js';
import { finalModuleOf, ownerModule } from './module-map.js';
import { inModules, isServerPath, isSharedPath, isWebPath } from './module-refs.js';
import { declarations, declaredName, type SourceInput } from './module-sockets-names.js';

export type SharedInput = SourceInput & { files: string[] };

/** 只有一家在用、但确实是全站标准的基础共用名字：name 是 modules/core/shared/index.ts 导出的名字，why 写为什么不归那一家 */
export const coreStandards: { name: string; why: string }[] = [
  { name: 'isPageHref', why: '页面地址：认站内页面地址是全站页面地址引擎的一部分' },
  { name: 'UserRole', why: '权限：账号角色是全站权限和级别的一部分' },
  { name: 'financePermissions', why: '权限：财务权限名单在全站权限登记里' },
  { name: 'financeOnlyPageAllowed', why: '权限：纯财务账号能开哪些页面，属全站权限规则' },
  { name: 'SseEvent', why: '推送格式：全站流式推送的事件形状' },
  { name: 'SseParser', why: '推送格式：全站流式推送的统一解析' },
  { name: 'serverBusy', why: '报错：服务器忙的全站统一报错' },
  { name: 'APP_VERSION', why: '程序版本号：基础自己的备份、库文件和前端升级提示两端都在用，搬不出基础' },
  { name: 'currencyNames', why: '币种叫法：全站的币种对照，几家页面经基础前端 moneyKit 的 currencyName 用（基础前端不算家，只数得到采购库存）' },
  { name: 'taxRateToBp', why: '税率精度：百分数换成库里的万分比，和几家都用的 percentFromTaxRateBp、readTaxRate 是同一套换算，拆开就有两份' },
];

/**
 * 插座合同：插座的类型要 typeof 一个值（zod 结构、名单常量），值只有一端用、又放不进 server/ 或 web/（插座文件不许引本模块
 * 实现），就留在共用层、不进出口（docs/架构/插座.md“共用层放什么”）。只许被本模块的插座文件和本模块实现引用。
 * file 是共用层文件，why 写插座要它的什么。
 */
export const socketContracts: { file: string; why: string }[] = [
  { file: 'modules/flow/shared/finance-source.ts', why: '插座 flowForFinanceFacts 的 financeContract 要 typeof financeSourceSchemas（财务口径的 zod 结构）' },
  { file: 'modules/admin/shared/record-modules.ts', why: '插座 adminForAssistant 的 recordModules 要 typeof recordModules（记录模块名单）' },
];

const CORE_EXIT = 'modules/core/shared/index.ts';
const isCoreShared = (f: string) => f.startsWith('modules/core/shared/');
const isModuleShared = (f: string) => /^modules\/[^/]+\/shared\//.test(f);
const isModuleSharedExit = (f: string) => isModuleShared(f) && isExit(f);
const moduleDir = (f: string) => f.split('/')[1];

/** 共用层被用的事实：谁用了哪个声明（key 是“文件:位置”）、谁加载了哪个共用层文件 */
type Facts = {
  symbols: { user: string; key: string }[];
  loads: { user: string; file: string }[];
  /** 出口的名字落到哪些声明 */
  keysOf: (exit: string, name: string) => string[];
  /** 声明在哪个文件 */
  declaredIn: Map<string, string>;
};

const factsCache = new WeakMap<SharedInput, Facts>();
const declKey = (file: string, node: ts.Node) => file + ':' + node.pos;

/**
 * 同一个文件里用到的顶层声明（G 自己用 N，N 也算 G 被用的那一端）：声明处和 export { } 之外还出现了这个名字就算，
 * 属性名同名也算（只会多算）
 */
function usedInFile(file: string, source: ts.SourceFile) {
  const declared = new Map<string, ts.Node[]>();
  const names = new Set<ts.Node>();
  for (const [name, node] of source.statements.flatMap(declaredName)) {
    declared.set(name, [...(declared.get(name) ?? []), node]);
    const id = ts.isVariableDeclaration(node) || ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) ||
      ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isEnumDeclaration(node) || ts.isModuleDeclaration(node)
      ? node.name
      : undefined;
    if (id) names.add(id);
  }
  const used = new Set<string>();
  const visit = (n: ts.Node) => {
    if (ts.isIdentifier(n) && declared.has(n.text) && !names.has(n) && !ts.isExportSpecifier(n.parent)) used.add(n.text);
    ts.forEachChild(n, visit);
  };
  visit(source);
  return [...used].flatMap((name) => (declared.get(name) ?? []).map((node) => ({ user: file, key: declKey(file, node) })));
}

function sharedFacts(input: SharedInput): Facts {
  const known = factsCache.get(input);
  if (known) return known;
  const { exported, source } = declarations(input);
  const declaredIn = new Map<string, string>();
  const keys = new Map<string, string[]>();
  const keysOf = (target: string, name: string) => {
    const at = target + ' ' + name;
    const found = keys.get(at) ?? exported(target, name).map((d) => {
      const key = declKey(d.file, d.node);
      declaredIn.set(key, d.file);
      return key;
    });
    keys.set(at, found);
    return found;
  };
  const sharedFiles = input.files.filter((f) => inModules(f) && isSharedPath(f));
  // 共用层以外的文件引共用层，字面量路径里一定有 shared；算出来的加载另查
  const users = input.files.filter((f) => inModules(f) && (isSharedPath(f) || MAY_COMPUTE.test(input.read(f)) || input.read(f).includes('shared')));
  const { uses, unclear } = exitUses({ files: users, read: input.read }, sharedFiles, (f, t) => f !== t);
  // 看不出取了什么的按取了对方全部名字算
  const everything = exitNames([...new Set(unclear.map((u) => u.target))].filter((t) => sharedFiles.includes(t)), input.read);
  const taken = [
    ...uses.filter((u) => !u.forward),
    ...unclear.flatMap((u) => {
      const names = everything.get(u.target);
      return names ? [{ file: u.file, target: u.target, names: names.map(([n]) => n) }] : [];
    }),
  ];
  const inFile = sharedFiles.flatMap((f) => usedInFile(f, source(f)));
  for (const { user, key } of inFile) declaredIn.set(key, user);
  const facts: Facts = {
    symbols: [...taken.flatMap((u) => u.names.flatMap((name) => keysOf(u.target, name).map((key) => ({ user: u.file, key })))), ...inFile],
    loads: taken.map((u) => ({ user: u.file, file: u.target })),
    keysOf,
    declaredIn,
  };
  factsCache.set(input, facts);
  return facts;
}

/**
 * 每个声明用在哪些地方（哪一端、哪一家），每个共用层文件被哪些地方引。direct(文件)：直接算的；undefined 是要顺着它自己
 * 被谁用来算的共用层文件
 */
function spread(facts: Facts, direct: (file: string) => string[] | undefined) {
  const labels = new Map<string, Set<string>>();
  const loaded = new Map<string, Set<string>>();
  const keysIn = new Map<string, string[]>();
  for (const [key, file] of facts.declaredIn) keysIn.set(file, [...(keysIn.get(file) ?? []), key]);
  const fileLabels = (f: string) => [...(loaded.get(f) ?? []), ...(keysIn.get(f) ?? []).flatMap((k) => [...(labels.get(k) ?? [])])];
  for (let grew = true; grew; ) {
    grew = false;
    const add = (map: Map<string, Set<string>>, key: string, values: string[]) => {
      const set = map.get(key) ?? new Set<string>();
      for (const v of values)
        if (!set.has(v)) {
          set.add(v);
          grew = true;
        }
      map.set(key, set);
    };
    for (const { user, key } of facts.symbols) add(labels, key, direct(user) ?? fileLabels(user));
    for (const { user, file } of facts.loads) add(loaded, file, direct(user) ?? fileLabels(user));
  }
  return {
    ofKeys: (keys: string[]) => new Set(keys.flatMap((k) => [...(labels.get(k) ?? [])])),
    ofFile: (file: string) => new Set(fileLabels(file)),
  };
}

const SERVER = '服务端';
const WEB = '前端';
const sideOf = (f: string) => (isServerPath(f) ? [SERVER] : isWebPath(f) ? [WEB] : isSharedPath(f) ? undefined : []);

/**
 * shared-one-side：各模块 shared/ 出口里只有一端用的名字一个一条；出口以外的共用层文件里不进出口、只有一端用的名字
 * 一个一条；没有导出名字的共用层文件只有一端引的一份一条（插座合同都不算）
 */
export function oneSideViolations(input: SharedInput, contracts = socketContracts): Violation[] {
  const facts = sharedFacts(input);
  const { ofKeys, ofFile } = spread(facts, sideOf);
  const exits = [...exitNames(input.files.filter(isModuleSharedExit), input.read)];
  const names = exits.flatMap(([exit, names]) =>
    names.flatMap(([name, line]) => {
      const sides = ofKeys(facts.keysOf(exit, name));
      return sides.size === 1 ? [{ module: ownerModule(exit).name, file: exit, line, what: '只有' + [...sides][0] + '用 ' + name }] : [];
    }),
  );
  // 出口以外的共用层文件一律按名字查（经出口的名字已在上面查过，同一个声明只报一次）；没有导出名字、只靠加载时执行的按文件查
  const seen = new Set(exits.flatMap(([exit, names]) => names.flatMap(([name]) => facts.keysOf(exit, name))));
  const inner = input.files.filter((f) => isModuleShared(f) && !isExit(f) && !contracts.some((c) => c.file === f));
  const innerExports = exitNames(inner, input.read);
  const innerNames = [...innerExports].flatMap(([file, names]) =>
    names.flatMap(([name, line]) => {
      const keys = facts.keysOf(file, name);
      if (keys.some((k) => seen.has(k))) return [];
      keys.forEach((k) => seen.add(k));
      const sides = ofKeys(keys);
      return sides.size === 1 ? [{ module: ownerModule(file).name, file, line, what: '只有' + [...sides][0] + '用 ' + name + '（不在出口）' }] : [];
    }),
  );
  const files = inner
    .filter((f) => !innerExports.get(f)?.length)
    .flatMap((file) => {
      const sides = ofFile(file);
      return sides.size === 1 ? [{ module: ownerModule(file).name, file, line: 1, what: '只有' + [...sides][0] + '引这份共用层文件' }] : [];
    });
  return [...names, ...innerNames, ...files];
}

/** 登记了却不合插座合同条件的：文件没了、不再只有一端引、本模块插座没引它、别的模块也引它 */
export function staleContracts(input: SharedInput, contracts = socketContracts): string[] {
  const facts = sharedFacts(input);
  const { ofFile } = spread(facts, sideOf);
  return contracts.flatMap(({ file }) => {
    if (!input.files.includes(file)) return [file + '：文件不在了，从 socketContracts 删掉这条登记'];
    const users = facts.loads.filter((l) => l.file === file && !isModuleShared(l.user)).map((l) => l.user);
    const problems = [
      ...(ofFile(file).size === 1 ? [] : ['已经不是只有一端引（该进出口或删掉登记）']),
      ...(users.some((u) => u.includes('/sockets/') && moduleDir(u) === moduleDir(file)) ? [] : ['本模块的插座没在引它']),
      ...[...new Set(users.filter((u) => moduleDir(u) !== moduleDir(file)))].map((u) => u + ' 也在引它（插座合同只给本模块）'),
    ];
    return problems.map((p) => file + '：' + p);
  });
}

/** 算家：基础的共用层顺着它自己被谁用算；基础别处、装配不算 */
const familyOf = (f: string) => {
  if (isCoreShared(f)) return undefined;
  const name = finalModuleOf(f)?.name;
  return name && name !== '基础' && name !== '装配' ? [name] : [];
};

/** 基础共用层出口的每个名字：基础以外有哪几家在用 */
function coreFamilies(input: SharedInput) {
  const facts = sharedFacts(input);
  const familiesOf = spread(facts, familyOf).ofKeys;
  const names = exitNames([CORE_EXIT], input.read).get(CORE_EXIT) ?? [];
  return names.map(([name, line]) => ({ name, line, families: [...familiesOf(facts.keysOf(CORE_EXIT, name))].sort() }));
}

/** core-shared-owner：基础共用层出口里基础以外只有一家在用的名字（登记在 standards 的不报），module 记那一家 */
export function coreOwnerViolations(input: SharedInput, standards = coreStandards): Violation[] {
  return coreFamilies(input)
    .filter(({ name, families }) => families.length === 1 && !standards.some((s) => s.name === name))
    .map(({ name, line, families: [owner] }) => ({ module: owner, file: CORE_EXIT, line, what: '基础以外只有 ' + owner + ' 在用 ' + name }));
}

/** 登记了却已不是“只有一家在用”（或出口里没了）的全站标准 */
export function staleStandards(input: SharedInput, standards = coreStandards): string[] {
  const found = new Map(coreFamilies(input).map((n) => [n.name, n.families]));
  return standards
    .filter((s) => found.get(s.name)?.length !== 1)
    .map((s) => s.name + '：' + (found.has(s.name) ? '已经不是只有一家在用' : CORE_EXIT + ' 已经不导出它') + '，从 coreStandards 删掉这条登记');
}
