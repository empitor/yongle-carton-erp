// 模块之间只经插座沟通的判定（检查在 module-sockets.test.ts，规则见 docs/架构/插座.md“插座：模块之间只经插座沟通”）。
// 第 1 条（检查名 sockets，带基线）：业务模块和装配（modules/、server/、src/、shared/ 下的源码）从别的模块 server/、schema/、web/
//   出口（index.ts、pages.ts、按需加载入口）取的每个名字都要是插座（插座类型或插座值，怎么认见 module-sockets-names.ts）。
//   提供方是基础的不查，shared/ 出口整份是插座区不查，测试和脚本不查；用的一方和提供方按终态模块算（同一个目录算一家）。
//   谁用了出口的哪些名字和出口表同一套（module-exports.ts 的 exitUses）；看不出取了哪些名字的也算一条，改成写明名字的引用。
//   插座文件不在这条里，归第 10 条。
// 第 2–11 条（没有基线）：插座文件的写法（module-sockets-files.ts），验收测试的位置、引用和成员覆盖（module-sockets-tests.ts），
//   出口不转出插座值的类型、起名、一个文件一个插座、分层模块里放最下一层（module-sockets-shape.ts），
//   插座文件从别家出口取的类型也只能是插座（第 10 条，本文件 socketExposedViolations），
//   同一个模块不同层的插座值不同名、名字里标层的词和层对上（第 11 条，module-sockets-shape.ts），
//   前端插座值起名看得出给谁用、插槽形状文件的位置（第 12 条，module-sockets-shape.ts），
//   插座露出整个服务：插座文件里和插座值标注时填的类型参数（第 13 条，module-sockets-wide.ts），
//   业务模块 shared/ 里不写类（第 14 条，module-sockets-wide.ts），给装配的插座值只有装配引（第 15 条，本文件 forAppUseViolations）。
import { readFileSync } from 'node:fs';
import type { Violation } from './module-baseline.js';
import { exitNames, exitUses, isExit, MAY_COMPUTE } from './module-exports.js';
import { finalModuleOf, ownerModule } from './module-map.js';
import { all, inModules, isModuleTestPath, pathLikeSegments, resolve, testFiles } from './module-refs.js';
import { isSocketPath, socketFileViolations } from './module-sockets-files.js';
import { declarationsOf, moduleDir, type SourceInput } from './module-sockets-names.js';
import {
  exportedTypeViolations, layerWordViolations, namingViolations, sameNameViolations, sharedNameViolations, singleSocketViolations,
  slotFileViolations, socketLayerViolations, webNameViolations, type SharedValueAt, type SocketTypeAt,
} from './module-sockets-shape.js';
import { memberViolations, testPlaceViolations, testReferenceViolations, type SocketValueAt } from './module-sockets-tests.js';
import { isForAppType, sharedClassViolations, wideSocketFileViolations, wideTypeArgumentViolations } from './module-sockets-wide.js';
import { testOwner } from './module-test-refs.js';

/** 判定要的：参与的文件（模块源码、出口、插座文件、模块的测试）、读文件、解析相对路径 */
export type SocketInput = SourceInput & { files: string[] };

/** 提供方出口：基础以外的模块 server/、schema/、web/ 下的出口文件 */
export const isProviderExit = (f: string) => /^modules\/(?!core\/)[^/]+\/(?:server|schema|web)\//.test(f) && isExit(f);
/** 一个文件算哪一家：按终态模块，同一个目录的服务端、共用、前端、测试算一家 */
export const familyOf = (f: string) => (isModuleTestPath(f) ? testOwner(f) : finalModuleOf(f)?.name) ?? ownerModule(f).name;

/**
 * 别的模块的文件引 modules/<模块>/<server|schema|web>/ 下的出口，静态引用的路径是字面量，没写转义时一定照字先写 <模块>/ 再写那一段；
 * 路径可能写了转义的（pathLikeSegments 的 escaped：. 开头的字符串里有反斜杠、以能转出点的转义开头、文字里有 \u）整份过一遍；
 * 这几样都没有、也没有算出来的加载（MAY_COMPUTE）的文件引不到，不用整份解析取名字
 */
function mayUse(exits: string[]) {
  const dirs = [...new Set(exits.map((e) => e.split('/')[1]))];
  const hint = new RegExp('\\b(?:' + dirs.join('|') + ')\\/[^\'"`\\r\\n]*\\b(?:server|schema|web)\\b');
  return (text: string) => MAY_COMPUTE.test(text) || hint.test(text) || pathLikeSegments(text).escaped;
}

const byPlace = (list: Violation[]) => list.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.what.localeCompare(b.what));

/** 报错的说法：取了不是插座的名字（提供方、名字）、看不出取了哪些名字（提供方、那段代码） */
type Wording = { taken: (provider: string, name: string) => string; unclear: (provider: string, code: string) => string };

/** users 从别家出口 exits 取的名字：不是插座的同一个文件同一个名字一条（取最前一行），看不出取了哪些名字的一处一条 */
function nonSocketUses(input: SocketInput, users: string[], exits: string[], say: Wording): Violation[] {
  const { uses, unclear } = exitUses({ files: users, read: input.read }, exits, (f, exit) => familyOf(f) !== familyOf(exit));
  const { socketName } = declarationsOf(input);
  const found = new Map<string, Violation>();
  for (const use of uses)
    for (const name of use.names) {
      if (socketName(use.target, name)) continue;
      const what = say.taken(familyOf(use.target), name);
      const known = found.get(use.file + ' ' + what);
      if (!known || use.line < known.line) found.set(use.file + ' ' + what, { module: familyOf(use.file), file: use.file, line: use.line, what });
    }
  const unclearUses = unclear
    .filter((u) => exits.includes(u.target))
    .map((u) => ({ module: familyOf(u.file), file: u.file, line: u.line, what: say.unclear(familyOf(u.target), u.code) }));
  return byPlace([...found.values(), ...unclearUses]);
}

/** 第 1 条：插座文件以外的用的文件 × 用的名字，不是插座的一条；看不出取了哪些名字的一处一条（插座文件归第 10 条） */
export function socketUseViolations(input: SocketInput): Violation[] {
  const exits = input.files.filter(isProviderExit);
  if (!exits.length) return [];
  const hinted = mayUse(exits);
  const users = input.files.filter((f) => inModules(f) && !isSocketPath(f) && hinted(input.read(f)));
  return nonSocketUses(input, users, exits, {
    taken: (provider, name) => '用了 ' + provider + ' 的 ' + name + '，不是插座',
    unclear: (provider, code) => '看不出用了 ' + provider + ' 的哪些名字：' + code,
  });
}

const SEE = '（docs/架构/插座.md“插座：模块之间只经插座沟通”）';

/**
 * 给装配的插座值（标注的插座类型叫 …ForApp，装配拿实例用）只许装配（server/、src/）和提供方自己（含它的测试）引：
 * 别家经它就拿到了整个实现。查的是业务模块的源码（含插座文件）和根下 shared/；测试（模块的、根下 tests/ 的）
 * 要搭起整个系统，和装配一样可以引。看不出取了哪些名字的，出口里有给装配的插座值就报
 */
export function forAppUseViolations(input: SocketInput): Violation[] {
  const exits = input.files.filter(isProviderExit);
  if (!exits.length) return [];
  const hinted = mayUse(exits);
  const users = input.files.filter((f) => /^(?:modules|shared)\//.test(f) && !isModuleTestPath(f) && hinted(input.read(f)));
  const { uses, unclear } = exitUses({ files: users, read: input.read }, exits, (f, exit) => familyOf(f) !== familyOf(exit));
  const { socketName } = declarationsOf(input);
  const forApp = (exit: string, name: string) => {
    const socket = socketName(exit, name);
    return socket?.kind === 'value' && isForAppType(socket.type);
  };
  const how = '：给装配的插座值只有装配（server/、src/）引，别家用这个模块的插座' + SEE;
  const named = uses.flatMap((use) => use.names.filter((name) => forApp(use.target, name)).map((name) => ({
    module: familyOf(use.file), file: use.file, line: use.line, what: '用了 ' + familyOf(use.target) + ' 的 ' + name + how,
  })));
  const holds = new Set([...exitNames(exits, input.read)].filter(([exit, names]) => names.some(([n]) => forApp(exit, n))).map(([exit]) => exit));
  const opaque = unclear.filter((u) => holds.has(u.target)).map((u) => ({
    module: familyOf(u.file), file: u.file, line: u.line, what: '看不出用没用 ' + familyOf(u.target) + ' 给装配的插座值：' + u.code + how,
  }));
  return byPlace([...named, ...opaque]);
}

/**
 * 第 10 条：插座文件从别家 server/、schema/、web/ 出口取的类型也只能是插座（取法和第 1 条同一套）。插座成员的类型露出
 * 别家的服务类、实现类型，用的一方经这个插座就拿到了别家整个实现；所以插座文件单独查、没有基线，一条都不许有
 */
export function socketExposedViolations(input: SocketInput): Violation[] {
  const exits = input.files.filter(isProviderExit);
  const sockets = input.files.filter(isSocketPath);
  if (!exits.length || !sockets.length) return [];
  return nonSocketUses(input, sockets, exits, {
    taken: (provider, name) => '插座露出了 ' + provider + ' 的 ' + name + '，不是它的插座：插座里别家的东西只用它的插座类型、插座值或 shared/ 出口里的名字' + SEE,
    unclear: (provider, code) => '看不出插座用了 ' + provider + ' 的哪些名字：' + code + '，写成 import type { 名字 }' + SEE,
  });
}

/** 共用层出口 */
const isSharedExit = (f: string) => /^modules\/(?!core\/)[^/]+\/shared\/index\.ts$/.test(f);

/** 有插座文件的模块的出口里：插座值（标注了本模块插座类型的值）、转出的插座类型；同一批模块共用层出口里的值 */
function socketExports(input: SocketInput) {
  const dirs = new Set(input.files.filter(isSocketPath).map((f) => moduleDir(f)));
  const exits = input.files.filter((f) => isProviderExit(f) && dirs.has(moduleDir(f)));
  const { socketName } = declarationsOf(input);
  const values = new Map<string, SocketValueAt>();
  const types: SocketTypeAt[] = [];
  for (const [exit, names] of exitNames(exits, input.read))
    for (const [name, line] of names) {
      const socket = socketName(exit, name);
      const dir = moduleDir(exit);
      if (socket?.kind === 'value' && dir) values.set(socket.type.file + ' ' + name, { dir, exit, name, type: socket.type });
      if (socket?.kind === 'type') types.push({ exit, name, line, decl: socket.decl });
    }
  const shared: SharedValueAt[] = [];
  for (const [exit, names] of exitNames(input.files.filter((f) => isSharedExit(f) && dirs.has(moduleDir(f))), input.read))
    for (const [name, line] of names) if (/^[a-z]/.test(name)) shared.push({ dir: moduleDir(exit) ?? '', exit, name, line });
  // 前端出口（不论有没有插座文件）转出的名字里不是插座值的：第 12 条报认不出
  const webOthers: { exit: string; name: string; line: number }[] = [];
  for (const [exit, names] of exitNames(input.files.filter((f) => isProviderExit(f) && /^modules\/[^/]+\/web\//.test(f)), input.read))
    for (const [name, line] of names) if (socketName(exit, name)?.kind !== 'value') webOthers.push({ exit, name, line });
  return { values: [...values.values()], types, shared, webOthers };
}

/** 第 2–15 条的组名 */
const GROUPS = [
  'files', 'exposed', 'place', 'references', 'members', 'exported', 'naming', 'single', 'layer', 'sameName', 'webNames', 'wide', 'wideArguments',
  'sharedClasses', 'forAppUses',
] as const;
export type SocketRuleGroup = (typeof GROUPS)[number];
type SocketExports = ReturnType<typeof socketExports>;

/** 第 2–13 条各一组的算法（x 取出口里的插座值、插座类型和共用层的值，第一次取时才算） */
const ruleGroups: Record<SocketRuleGroup, (input: SocketInput, x: () => SocketExports) => Violation[]> = {
  files: (input) => socketFileViolations(input, familyOf),
  exposed: (input) => socketExposedViolations(input),
  place: (input, x) => testPlaceViolations(input, x().values, familyOf),
  references: (input) => testReferenceViolations(input, familyOf),
  members: (input, x) => memberViolations(input, x().values, familyOf),
  exported: (_, x) => byPlace(exportedTypeViolations(x().values, x().types, familyOf)),
  naming: (_, x) => byPlace(namingViolations(x().values, familyOf)),
  single: (_, x) => byPlace(singleSocketViolations(x().values, familyOf)),
  layer: (input) => byPlace(socketLayerViolations(input.files, familyOf)),
  sameName: (_, x) => byPlace([
    ...sameNameViolations(x().values, familyOf),
    ...layerWordViolations(x().values, familyOf),
    ...sharedNameViolations(x().values, x().shared, familyOf),
  ]),
  webNames: (input, x) => byPlace([...webNameViolations(x().values, x().webOthers, familyOf), ...slotFileViolations(input.files, familyOf)]),
  wide: (input) => byPlace(wideSocketFileViolations(input, familyOf)),
  wideArguments: (input, x) => byPlace(wideTypeArgumentViolations(input, x().values, familyOf)),
  sharedClasses: (input) => byPlace(sharedClassViolations(input, familyOf)),
  forAppUses: (input) => forAppUseViolations(input),
};

/** 第 2–15 条，各一组；给了 only 的只算这几组（别的组是空的，真实项目上各条测试只算自己那几组） */
export function socketRuleViolations(input: SocketInput, only: readonly SocketRuleGroup[] = GROUPS) {
  let exports: SocketExports | undefined;
  const lazy = () => (exports ??= socketExports(input));
  const run = (group: SocketRuleGroup) => (only.includes(group) ? ruleGroups[group](input, lazy) : []);
  return {
    files: run('files'), exposed: run('exposed'), place: run('place'), references: run('references'), members: run('members'),
    exported: run('exported'), naming: run('naming'), single: run('single'), layer: run('layer'), sameName: run('sameName'),
    webNames: run('webNames'), wide: run('wide'), wideArguments: run('wideArguments'),
    sharedClasses: run('sharedClasses'), forAppUses: run('forAppUses'),
  };
}
/** 真实项目：模块源码和测试（读过的文件记着，筛文件和取名字只读一遍） */
export function projectSocketInput(): SocketInput {
  const texts = new Map<string, string>();
  const read = (f: string) => {
    const known = texts.get(f);
    if (known !== undefined) return known;
    const text = readFileSync(f, 'utf8');
    texts.set(f, text);
    return text;
  };
  return { files: [...all, ...testFiles], read, resolve };
}
