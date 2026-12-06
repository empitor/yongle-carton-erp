// 插座的出口、起名、一个文件一个、放在哪层（module-sockets 第 6–9 条，docs/架构/插座.md“插座：模块之间只经插座沟通”）：
// 6. 出口：不转出标注了插座值的那个插座类型（用的一方写 typeof 值名）；不挂在值上的纯数据形状照放行。
// 7. 起名：插座类型名 = 值名首字母大写，插座文件名 = 值名的连字符写法（financeFacts → FinanceFacts、finance-facts.ts）。
//    <提供方>For<使用方> 这类起名看不出意思，留给审查。
// 8. 一个插座文件最多一个标注了出口值的插座类型。
// 9. 分了层的模块（模块表的 layers），sockets/ 下的文件要落在最下一层（layers[0]）。
// 11. 同一个模块不同层的插座值不同名：服务端的用原名，前端的叫 <提供方>WebFor<使用方>（documentsWebForAssistant），
//     共用层（shared/index.ts 的值）的叫 <提供方>SharedFor<使用方>（salesSharedForFlow）。名字里标层的词要和层对上：
//     服务端插座值不带 Server、Web、Shared，前端的只标 Web，共用层的只标 Shared。
// 12. 前端插座值的名字看得出给谁用（webNameViolations）；插槽形状文件 <模块>-slots.ts 只在本模块 web/sockets/ 下。
import type { Violation } from './module-baseline.js';
import { finalModules, layerOf, moduleOf } from './module-map.js';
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

/** 共用层出口（shared/index.ts）里的值：哪个模块目录、哪个出口、名字、哪一行 */
export type SharedValueAt = { dir: string; exit: string; name: string; line: number };

/** 名字里标层的词：<提供方>WebFor<使用方>、<提供方>SharedFor<使用方>；服务端不标 */
const LAYER_WORD = /(Server|Web|Shared)(?=For[A-Z])/;
const plainName = (name: string) => name.replace(LAYER_WORD, '').replace('Server', '');
/** salesForOverview → salesWebForOverview；没有 For 的插在最后一个词前：flowReads → flowSharedReads */
const withWord = (name: string, word: string) => plainName(name).replace(/For(?=[A-Z])|[A-Z][a-z0-9]*$/, (m) => word + m);
const NAMING = '服务端的用原名，前端的叫 <提供方>WebFor<使用方>，共用层的叫 <提供方>SharedFor<使用方>';

/** 第 11 条（续）：服务端插座值带 Server 或别的层的词，前端插座值标的不是 Web */
export function layerWordViolations(values: SocketValueAt[], familyOf: (f: string) => string): Violation[] {
  return values.flatMap((v) => {
    const word = LAYER_WORD.exec(v.name)?.[1];
    if (sideOf(v.exit) === 'web') return word && word !== 'Web' ? [at(v.type, familyOf,
      '前端插座值 ' + v.name + ' 改叫 ' + withWord(v.name, 'Web') + '：' + NAMING + '，文件、类型和验收测试跟着改')] : [];
    return word || v.name.includes('Server') ? [at(v.type, familyOf,
      '服务端插座值 ' + v.name + ' 改叫 ' + plainName(v.name) + '：' + NAMING + '，文件、类型和验收测试跟着改')] : [];
  });
}

/**
 * 第 11 条（续）：共用层的值和本模块服务端或前端的插座值同名，或标的不是 Shared；
 * 和共用层同名的前端插座值也报（前端的叫 WebFor）
 */
export function sharedNameViolations(values: SocketValueAt[], shared: SharedValueAt[], familyOf: (f: string) => string): Violation[] {
  const sharedNames = new Set(shared.map((s) => s.dir + ' ' + s.name));
  const onShared = shared.flatMap((s) => {
    const word = LAYER_WORD.exec(s.name)?.[1];
    const clashes = new Set(values.filter((v) => v.dir === s.dir && v.name === s.name).map((v) => (sideOf(v.exit) === 'web' ? '前端' : '服务端')));
    const sides = (['服务端', '前端'] as const).filter((side) => clashes.has(side));
    if (!sides.length && (!word || word === 'Shared')) return [];
    const what = (sides.length ? '共用层的值 ' + s.name + ' 和本模块' + sides.join('、') + '的插座值同名' : '共用层的值 ' + s.name + ' 标的层不对') +
      '：改叫 ' + withWord(s.name, 'Shared') + '（' + NAMING + '），文件和用的地方跟着改';
    return [{ module: familyOf(s.exit), file: s.exit, line: s.line, what: what + SEE }];
  });
  const onWeb = values.filter((v) => sideOf(v.exit) === 'web' && sharedNames.has(v.dir + ' ' + v.name) && LAYER_WORD.exec(v.name)?.[1] !== 'Web')
    .map((v) => at(v.type, familyOf, '前端插座值 ' + v.name + ' 和本模块共用层的值同名：改叫 ' + withWord(v.name, 'Web') +
      '（' + NAMING + '），文件、类型和验收测试跟着改'));
  return [...onShared, ...onWeb];
}

/** 提供方的名字：模块目录的驼峰写法（modules/finance-facts → financeFacts） */
const providerOf = (dir: string) => dir.slice(dir.lastIndexOf('/') + 1).replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 起名里能写的使用方：模块表里各模块目录名的驼峰写法（首字母大写），和装配 App */
const USERS = new Set([
  'App',
  ...finalModules.flatMap((m) => m.paths).flatMap((p) => {
    const dir = /^modules\/([^/]+)\//.exec(p)?.[1];
    return dir ? [providerOf(dir).replace(/^./, (c) => c.toUpperCase())] : [];
  }),
]);

/**
 * 第 12 条：前端插座值照规矩起名，看得出给谁用。模块出口 web/index.ts 里的：<提供方>For<使用方>、<提供方>WebFor<使用方>，
 * 几家共用的组件包 <提供方>Parts、档案读法 <提供方>CatalogReads，整个模块只给一家用的用模块名；
 * 按需加载入口（web/ 下别的出口，pages.ts 这类）里的：<提供方>PagesFor<使用方>（同一家有两个入口的在 Pages 前加一个词），
 * 几家共用的 <提供方>Pages。<使用方> 只许是模块目录名的驼峰写法或 App。换个说法起的名（xxxApi、xxxDocuments、xxxEditorFor…、
 * For 后面接的不是模块）看不出给谁用，各层同名也就查不出来
 */
export function webNameViolations(
  values: SocketValueAt[],
  others: { exit: string; name: string; line: number }[],
  familyOf: (f: string) => string,
): Violation[] {
  const unknown = others.map((o) => ({
    module: familyOf(o.exit), file: o.exit, line: o.line,
    what: '前端出口转出的 ' + o.name + ' 认不出：前端出口只转出插座值（标注了本模块 web/sockets/ 里插座类型的值），类型、组件、函数都包进插座值' + SEE,
  }));
  return [...unknown, ...values.filter((v) => sideOf(v.exit) === 'web').flatMap((v) => {
    const p = providerOf(v.dir);
    const P = escapeRe(p);
    const lazy = !v.exit.endsWith('/web/index.ts');
    const shape = lazy
      ? new RegExp('^' + P + '(?:(?:[A-Z][a-z0-9]*)?PagesFor([A-Z][A-Za-z0-9]*)|Pages)$')
      : new RegExp('^' + P + '(?:(?:Web)?For([A-Z][A-Za-z0-9]*)|Parts|CatalogReads)?$');
    const m = shape.exec(v.name);
    if (m && (m[1] === undefined || USERS.has(m[1]))) return [];
    const user = '<使用方> 是使用方模块目录名的驼峰写法或 App';
    const what = lazy
      ? '按需加载入口 ' + v.exit + ' 的插座值 ' + v.name + ' 起名看不出给谁用：叫 ' + p + 'PagesFor<使用方>（同一家有两个入口的在 Pages 前加一个词区分），' +
        '几家共用的叫 ' + p + 'Pages；' + user
      : '前端插座值 ' + v.name + ' 起名看不出给谁用：每家使用方一个，叫 ' + p + 'WebFor<使用方>（' + NAMING + '），' + user + '；几家共用的组件包叫 ' + p +
        'Parts、档案读法叫 ' + p + 'CatalogReads，几家共用的别的读法不另开插座（各家插座的成员引同一份纯形状）';
    return [at(v.type, familyOf, what + '，文件、类型和验收测试跟着改')];
  })];
}
/** 插槽形状文件：<模块>-slots.ts 只放在本模块 web/sockets/ 下，文件名的模块就是所在模块 */
export function slotFileViolations(files: string[], familyOf: (f: string) => string): Violation[] {
  return files.flatMap((f) => {
    const m = /^modules\/([^/]+)\/(server|schema|web)\/sockets\/([a-z0-9-]+)-slots\.ts$/.exec(f);
    if (!m || (m[2] === 'web' && m[3] === m[1])) return [];
    const what = '插槽形状文件要叫 modules/' + m[1] + '/web/sockets/' + m[1] + '-slots.ts：插槽是前端的，' +
      '要插槽的模块在自己的 web/sockets/<模块>-slots.ts 写要的形状（纯形状文件，没有插座值）';
    return [{ module: familyOf(f), file: f, line: 1, what: what + SEE }];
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
