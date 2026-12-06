// 模块之间只经插座沟通的判定（检查在 module-sockets.test.ts，规则见 docs/架构/插座.md“插座：模块之间只经插座沟通”）。
// 第 1 条（检查名 sockets，带基线）：业务模块和装配（modules/、server/、src/、shared/ 下的源码）从别的模块 server/、schema/、web/
//   出口（index.ts、pages.ts、按需加载入口）取的每个名字都要是插座（插座类型或插座值，怎么认见 module-sockets-names.ts）。
//   提供方是基础的不查，shared/ 出口整份是插座区不查，测试和脚本不查；用的一方和提供方按终态模块算（同一个目录算一家）。
//   谁用了出口的哪些名字和出口表同一套（module-exports.ts 的 exitUses）；看不出取了哪些名字的也算一条，改成写明名字的引用。
// 第 2–9 条（没有基线）：插座文件的写法（module-sockets-files.ts），验收测试的位置、引用和成员覆盖（module-sockets-tests.ts），
//   出口不转出插座值的类型、起名、一个文件一个插座、分层模块里放最下一层（module-sockets-shape.ts）。
import { readFileSync } from 'node:fs';
import type { Violation } from './module-baseline.js';
import { exitNames, exitUses, isExit, MAY_COMPUTE } from './module-exports.js';
import { finalModuleOf, ownerModule } from './module-map.js';
import { all, inModules, isModuleTestPath, resolve, testFiles } from './module-refs.js';
import { isSocketPath, socketFileViolations } from './module-sockets-files.js';
import { declarations, moduleDir, type SourceInput } from './module-sockets-names.js';
import {
  exportedTypeViolations, namingViolations, singleSocketViolations, socketLayerViolations, type SocketTypeAt,
} from './module-sockets-shape.js';
import { memberViolations, testPlaceViolations, testReferenceViolations, type SocketValueAt } from './module-sockets-tests.js';
import { testOwner } from './module-test-refs.js';

/** 判定要的：参与的文件（模块源码、出口、插座文件、模块的测试）、读文件、解析相对路径 */
export type SocketInput = SourceInput & { files: string[] };

/** 提供方出口：基础以外的模块 server/、schema/、web/ 下的出口文件 */
export const isProviderExit = (f: string) => /^modules\/(?!core\/)[^/]+\/(?:server|schema|web)\//.test(f) && isExit(f);
/** 一个文件算哪一家：按终态模块，同一个目录的服务端、共用、前端、测试算一家 */
export const familyOf = (f: string) => (isModuleTestPath(f) ? testOwner(f) : finalModuleOf(f)?.name) ?? ownerModule(f).name;

/**
 * 别的模块的文件引 modules/<模块>/<server|schema|web>/ 下的出口，静态引用的路径是字面量，一定先写 <模块>/ 再写那一段；
 * 没有这种字样、也没有算出来的加载（MAY_COMPUTE）的文件引不到，不用整份解析取名字
 */
function mayUse(exits: string[]) {
  const dirs = [...new Set(exits.map((e) => e.split('/')[1]))];
  const hint = new RegExp('\\b(?:' + dirs.join('|') + ')\\/[^\'"`\\r\\n]*\\b(?:server|schema|web)\\b');
  return (text: string) => MAY_COMPUTE.test(text) || hint.test(text);
}

const byPlace = (list: Violation[]) => list.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.what.localeCompare(b.what));

/** 第 1 条：用的文件 × 用的名字，不是插座的一条；看不出取了哪些名字的一处一条 */
export function socketUseViolations(input: SocketInput): Violation[] {
  const exits = input.files.filter(isProviderExit);
  if (!exits.length) return [];
  const hinted = mayUse(exits);
  const users = input.files.filter((f) => inModules(f) && hinted(input.read(f)));
  const { uses, unclear } = exitUses({ files: users, read: input.read }, exits, (f, exit) => familyOf(f) !== familyOf(exit));
  const { socketName } = declarations(input);
  const found = new Map<string, Violation>();
  for (const use of uses)
    for (const name of use.names) {
      if (socketName(use.target, name)) continue;
      const what = '用了 ' + familyOf(use.target) + ' 的 ' + name + '，不是插座';
      const known = found.get(use.file + ' ' + what);
      if (!known || use.line < known.line) found.set(use.file + ' ' + what, { module: familyOf(use.file), file: use.file, line: use.line, what });
    }
  const unclearUses = unclear
    .filter((u) => exits.includes(u.target))
    .map((u) => ({ module: familyOf(u.file), file: u.file, line: u.line, what: '看不出用了 ' + familyOf(u.target) + ' 的哪些名字：' + u.code }));
  return byPlace([...found.values(), ...unclearUses]);
}

/** 有插座文件的模块的出口里：插座值（标注了本模块插座类型的值）、转出的插座类型 */
function socketExports(input: SocketInput) {
  const dirs = new Set(input.files.filter(isSocketPath).map((f) => moduleDir(f)));
  const exits = input.files.filter((f) => isProviderExit(f) && dirs.has(moduleDir(f)));
  const { socketName } = declarations(input);
  const values = new Map<string, SocketValueAt>();
  const types: SocketTypeAt[] = [];
  for (const [exit, names] of exitNames(exits, input.read))
    for (const [name, line] of names) {
      const socket = socketName(exit, name);
      const dir = moduleDir(exit);
      if (socket?.kind === 'value' && dir) values.set(socket.type.file + ' ' + name, { dir, exit, name, type: socket.type });
      if (socket?.kind === 'type') types.push({ exit, name, line, decl: socket.decl });
    }
  return { values: [...values.values()], types };
}

/** 第 2–9 条，各一组 */
export function socketRuleViolations(input: SocketInput) {
  const { values, types } = socketExports(input);
  return {
    files: socketFileViolations(input, familyOf),
    place: testPlaceViolations(input, values, familyOf),
    references: testReferenceViolations(input, familyOf),
    members: memberViolations(input, values, familyOf),
    exported: byPlace(exportedTypeViolations(values, types, familyOf)),
    naming: byPlace(namingViolations(values, familyOf)),
    single: byPlace(singleSocketViolations(values, familyOf)),
    layer: byPlace(socketLayerViolations(input.files, familyOf)),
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
