// 插座的出口、起名、一个文件一个、放在哪层（module-sockets 第 6–9 条，docs/架构/插座.md“插座：模块之间只经插座沟通”）：
// 6. 出口：不转出标注了插座值的那个插座类型（用的一方写 typeof 值名）；不挂在值上的纯数据形状照放行。
// 7. 起名：插座类型名 = 值名首字母大写，插座文件名 = 值名的连字符写法（financeFacts → FinanceFacts、finance-facts.ts）。
//    <提供方>For<使用方> 这类起名看不出意思，留给审查。
// 8. 一个插座文件最多一个标注了出口值的插座类型。
// 9. 分了层的模块（模块表的 layers），sockets/ 下的文件要落在最下一层（layers[0]）。
// 11. 同一个模块不同层的插座值不同名：服务端的用原名，前端的叫 <提供方>WebFor<使用方>（documentsWebForAssistant）。
import type { Violation } from './module-baseline.js';
import { layerOf, moduleOf } from './module-map.js';
import { isSocketPath } from './module-sockets-files.js';
import { lineOf, typeNameOf, type Decl } from './module-sockets-names.js';
import { stemOf, type SocketValueAt } from './module-sockets-tests.js';

/** 出口转出的插座类型：哪个出口、出口里的名字、哪一行、声明 */
export type SocketTypeAt = { exit: string; name: string; line: number; decl: Decl };

const SEE = '（docs/架构/插座.md“插座：模块之间只经插座沟通”）';
const typeNameFor = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);
/** financeFacts → finance-facts，financeForAI → finance-for-ai */
const fileNameFor = (value: string) => value.replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/([A-Z])([A-Z][a-z])/g, '$1-$2').toLowerCase();
const at = (decl: Decl, familyOf: (f: string) => string, what: string): Violation =>
  ({ module: familyOf(decl.file), file: decl.file, line: lineOf(decl), what: what + SEE });

/** 第 6 条：出口转出了某个插座值标注的插座类型 */
export function exportedTypeViolations(values: SocketValueAt[], types: SocketTypeAt[], familyOf: (f: string) => string): Violation[] {
  return types.flatMap((t) => {
    const value = values.find((v) => v.type.node === t.decl.node);
    if (!value) return [];
    const what = '出口转出了插座值 ' + value.name + ' 的类型 ' + t.name + '：插座类型不进出口，用的一方写 typeof ' + value.name +
      '，要起名的形状在自己那边取；只有不挂在值上的纯数据形状才导出类型名';
    return [{ module: familyOf(t.exit), file: t.exit, line: t.line, what: what + SEE }];
  });
}

/** 第 7 条：插座类型名、插座文件名和值名对不上 */
export function namingViolations(values: SocketValueAt[], familyOf: (f: string) => string): Violation[] {
  return values.flatMap((v) => {
    const type = typeNameOf(v.type.node) ?? '';
    const file = stemOf(v.type.file);
    return [
      ...(type === typeNameFor(v.name) ? [] : [at(v.type, familyOf,
        '插座值 ' + v.name + ' 的类型要叫 ' + typeNameFor(v.name) + '（现在叫 ' + type + '）：插座类型名是值名首字母大写')]),
      ...(file === fileNameFor(v.name) ? [] : [at(v.type, familyOf,
        '插座值 ' + v.name + ' 的插座文件要叫 ' + fileNameFor(v.name) + '.ts（现在是 ' + file + '.ts）：插座文件名是值名的连字符写法')]),
    ];
  });
}

/** 第 8 条：同一个插座文件里第二个起标注了出口值的插座类型，一个一条 */
export function singleSocketViolations(values: SocketValueAt[], familyOf: (f: string) => string): Violation[] {
  const byFile = new Map<string, SocketValueAt[]>();
  for (const v of values) {
    const list = byFile.get(v.type.file) ?? [];
    if (!list.some((x) => x.type.node === v.type.node)) byFile.set(v.type.file, [...list, v]);
  }
  return [...byFile.values()].flatMap((list) => {
    const [first, ...rest] = [...list].sort((a, b) => a.type.node.pos - b.type.node.pos);
    return rest.map((v) => at(v.type, familyOf, '这个插座文件已有插座 ' + typeNameOf(first.type.node) + '，' + typeNameOf(v.type.node) +
      '（插座值 ' + v.name + '）另放 sockets/' + fileNameFor(v.name) + '.ts：一个插座文件只放一个插座'));
  });
}

/** 出口在哪一层：server、schema、web */
const sideOf = (exit: string) => /^modules\/[^/]+\/(server|schema|web)\//.exec(exit)?.[1];

/** 第 11 条：同一个模块不同层（server、schema、web）的插座值同名，服务端以外的每个一条 */
export function sameNameViolations(values: SocketValueAt[], familyOf: (f: string) => string): Violation[] {
  const byName = new Map<string, SocketValueAt[]>();
  for (const v of values) byName.set(v.dir + ' ' + v.name, [...(byName.get(v.dir + ' ' + v.name) ?? []), v]);
  return [...byName.values()].flatMap((list) => {
    if (new Set(list.map((v) => sideOf(v.exit))).size < 2) return [];
    return list.filter((v) => sideOf(v.exit) !== 'server').map((v) => {
      const rename = sideOf(v.exit) === 'web' && v.name.includes('For') ? '前端的叫 ' + v.name.replace('For', 'WebFor') : '这一层的另起名';
      return at(v.type, familyOf, '插座值 ' + v.name + ' 和本模块别的层的插座值同名：服务端的用原名，' + rename +
        '（<提供方>WebFor<使用方>），文件、类型和验收测试跟着改');
    });
  });
}

/** 第 9 条：分了层的模块里，不在最下一层的插座文件 */
export function socketLayerViolations(files: string[], familyOf: (f: string) => string): Violation[] {
  return files.filter(isSocketPath).flatMap((f) => {
    const rule = moduleOf(f);
    const bottom = rule?.layers?.[0];
    if (!rule || !bottom || layerOf(f, rule) === 0) return [];
    const what = '分了层的模块 ' + rule.name + ' 的插座文件要落在最下一层“' + bottom.name + '”：在 tests/checks/module-map.ts 把 ' +
      f.slice(0, f.lastIndexOf('/') + 1) + ' 加进这个模块 layers 的第一层（模块里谁都能引插座）';
    return [{ module: familyOf(f), file: f, line: 1, what: what + SEE }];
  });
}
