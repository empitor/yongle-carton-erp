// 业务模块里基础名字的写法，先按文字筛（module-core-forms.ts 调，放行名单见那份开头）：每处 X 前后的字样一看就在放行名单里
// （调用、取成员、JSX 标签、运算……）的不解析；有一处看不准的（含看着像注释、认不准是不是注释的）、文字上可能另起了和基础名字
// 同名的绑定的，回 undefined，整份解析再认。
import type { FileForms, FormRules } from './module-core-forms.js';
import type { SourceInput } from './module-sockets-names.js';

type Binding = { local: string; target: string; name: string; composite: boolean; typeOnly: boolean };

const PLAIN = /\bimport\s+(type\s+)?\{([^}]*)\}\s*from\s*(['"])([^'"\n]+)\3/g;
const SPECS = /(?:\bfrom|\bimport|\brequire)(?:\s*\()?\s*(['"])([^'"\n]+)\1/g;
const LOCAL_EXPORT = /\bexport\s+(?:type\s+)?\{[^}]*\}(?!\s*from)|\bexport\s+default\s+(?!(?:async\s+)?function\b|(?:abstract\s+)?class\b)|\bexport\s*=/;
/** X 后面跟着这些：调用、取成员、类型参数、模板标签、按键取值、运算和比较、当条件 */
const USED_AFTER = /^(?:\(|\?\.|\.(?!\.)|<|`|\[|\+\+|--|[*%^]|\/(?![/*])|\+(?!=)|-(?!=)|[=!]==?|<=|>=|>|&(?![&=])|\|(?![|=])|\?(?![?:.])|(?:instanceof|in)\b)/;
/** X 前面是这些：JSX 标签和类型参数、模板、关键字、运算和比较（return、=>、yield、await 不在里面：函数原样交出去要整份认） */
const USED_BEFORE =
  /(?:<\/?|\$\{|(?<![\w$.])(?:new|typeof|instanceof|keyof|extends|implements|as|satisfies|throw|void|case|delete|in)|[*%^~]|[+-]|(?<![/*])\/|[=!]==?|<=|>=|(?<![=-])>|(?<![!=<>])!|(?<!&)&|(?<!\|)\|)$/;
/** 原样装起来的调用（Object.freeze(、new Map( 这类）的开头：X 当它的参数不算拿来用 */
const HOLDER_CALL = /(?<![\w$.])(?:Object\.(?:freeze|seal|assign|fromEntries)|Array\.(?:of|from)|Map|Set|WeakMap)(?:\s*<[^()]*>)?\s*\($/;
const lineAt = (text: string, at: number) => {
  let line = 1;
  for (let i = text.indexOf('\n'); i !== -1 && i < at; i = text.indexOf('\n', i + 1)) line++;
  return line;
};

/** 引基础的 import { }：认得的名字、这几句在全文的位置、全部本地名字（常数也在里面）；有一项认不出 odd 为真 */
function plainImports(file: string, text: string, input: SourceInput, rules: FormRules) {
  const bindings: Binding[] = [];
  const spans: [number, number][] = [];
  const locals: string[] = [];
  let odd = false;
  for (const m of text.matchAll(PLAIN)) {
    const target = m[4].startsWith('.') ? input.resolve(file, m[4]) : null;
    if (!target || !rules.isCore(target)) continue;
    spans.push([m.index, m.index + m[0].length]);
    for (const part of m[2].split(',').filter((p) => p.trim())) {
      const e = /^\s*(type\s+)?([\w$]+)(?:\s+as\s+([\w$]+))?\s*$/.exec(part);
      if (e) locals.push(e[3] ?? e[2]);
      if (!e) odd = true;
      else if (!rules.isConstant(target, e[2])) {
        const typeOnly = !!m[1] || !!e[1] || rules.isType(target, e[2]);
        bindings.push({ local: e[3] ?? e[2], target, name: e[2], composite: rules.isComposite(target, e[2]), typeOnly });
      }
    }
  }
  return { bindings, spans, locals, odd };
}

/** 另起同名绑定的样子：[X 后面, X 前面] 两头都对上的那一处可能是绑定 */
const BINDING_SHAPES: [RegExp, RegExp][] = [
  // 声明关键字后面、解构声明里、展开后面
  [/^/, /(?:\b(?:const|let|var|using|function|class|interface|type|enum|namespace|module|infer|import)(?:\s*\*\s*|\s+)|\b(?:const|let|var|using)\s*[{[][^;=()]*|\.\.\.\s*)$/],
  // 带函数体或箭头的参数表里
  [/^(?:\s*(?:[,=}\]]|\??:(?!:))(?:[^()]|\([^()]*\))*|\s*)\)\s*(?::[^{};=]*)?(?:\{|=>)/, /[(,{[]\s*$/],
  // 带类型的参数（没有函数体的签名、索引签名 [X: string] 也算；对象里 , X: 值 也会筛进来）
  [/^\s*\??:(?!:)/, /[(,[]\s*$/],
  // 单个参数的箭头函数（类型谓词 is X =>、返回类型 ): X =>、联合类型里的不算）
  [/^\s*=>/, /(?<!(?:\)\s*:|[|&]|\bis)\s*)$/],
  // 类型参数：函数、类、接口、类型的
  [/^\s*(?:[,>=]|extends\b)/, /\b(?:function\s*(?:\*\s*)?(?:[\w$]+\s*)?|(?:class|interface|type)\s+[\w$]+\s*)<(?:[^<>]*,)?\s*$/],
  // 类型参数：带约束或默认的
  [/^\s*(?:extends\b|=(?![=>]))/, /[<,]\s*$/],
  // 类型参数：带函数体的方法
  [/^(?=\s*[,>=])[^<>()]*>\s*\([^()]*\)\s*(?::[^{};]*)?\{/, /[\w$]\s*<(?:[^<>()]*,)?\s*$/],
  // 类型参数：函数类型、泛型箭头、方法签名
  [/^(?=\s*[,>])[^<>()]*>\s*\(/,/(?:[=:(,|&;{}\n]|=>)\s*(?:[\w$]+\??\s*)?<(?:[^<>()]*,)?\s*$/],
  // 类型参数：映射类型的 [X in …]
  [/^\s+in\b/, /\[\s*$/],
];

/**
 * 文字上可能另起了和基础名字同名的绑定（body 是去掉了引基础那几句的全文）：每处名字看前后字样，像声明、解构、展开、参数、
 * 类型参数的就算。只是可能，交给整份解析认准
 */
function mayBind(body: string, names: string[]) {
  if (!names.length) return false;
  const find = new RegExp(String.raw`(?<![\w$])(?:` + names.map((x) => x.replace(/\$/g, String.raw`\$`)).join('|') + String.raw`)(?![\w$])`, 'g');
  for (const m of body.matchAll(find)) {
    const before = body.slice(Math.max(0, m.index - 200), m.index);
    const after = body.slice(m.index + m[0].length, m.index + m[0].length + 200);
    if (before.endsWith('.') && !before.endsWith('...')) continue;
    if (BINDING_SHAPES.some(([a, b]) => a.test(after) && b.test(before))) return true;
  }
  return false;
}

/** 一处 X（合成件是 X.成员，到 end 为止）前后的字样一看就在放行名单里 */
function plainlyUsed(text: string, start: number, end: number, typeOnly: boolean) {
  const near = text.slice(Math.max(0, start - 32), start).trimEnd();
  const before = near.slice(-14);
  const after = text.slice(end, end + 32).trimStart();
  // 属性名、参数名、标签（{ X: 1 }、(X: T)），不是在读 X
  if (/^\??:(?!:)/.test(after) && /[{,;(]$/.test(before)) return true;
  if (/[\w$)\]>]\s*\($/.test(before) && after.startsWith(')') && !/(?<![\w$])return\s*\($/.test(before) && !HOLDER_CALL.test(near)) return true;
  if (typeOnly && /(?:[:,<|&{[]|=>)$/.test(before)) return true;
  return USED_AFTER.test(after) || USED_BEFORE.test(before);
}

/**
 * 写在注释里的，不是引用：整行 // 注释、行尾 // 后面（前面的引号都配对，不在字符串里）、块注释里（这行以 /* 或 * 开头、
 * 这行到它为止没收尾，往前最近的 /* 在最近的 *\/ 后面）。看不准的当代码，交给整份解析
 */
function inComment(text: string, at: number) {
  const head = text.slice(text.lastIndexOf('\n', at - 1) + 1, at);
  if (/^\s*\/\//.test(head)) return true;
  const line = /(?:^|\s)\/\/\s/.exec(head);
  if (line && ["'", '"', '`'].every((q) => head.slice(0, line.index).split(q).length % 2 === 1)) return true;
  return /^\s*\/?\*/.test(head) && !head.includes('*/') && text.lastIndexOf('/*', at) > text.lastIndexOf('*/', at);
}

/** 文字筛的一处不是在读这个名字：别的名字的一截、属性名（... 展开除外）、引入句里、注释里 */
function notARead(text: string, at: number, inside: (at: number) => boolean) {
  const prev = text[at - 1] ?? '';
  return /[\w$]/.test(prev) || (prev === '.' && text.slice(at - 3, at) !== '...') || inside(at) || inComment(text, at);
}

/**
 * 本地换名、解构，整句就是它、前面不带 export：const A = X;、type A = X;、const { a, b: c } = X;（句首要看得见：
 * 前面是换行或 ; { }，从文件头起的前面补一个换行；截出来的一段从句子中间开头的不算）
 */
const LOCAL_ALIAS = /[;{}\n]\s*(const|let|var|type)\s+([\w$]+|\{[^{}]*\})\s*(?::[^=;{}]*)?=$/d;
/** 解构里点名的一项：a、b: c、d = 1 */
const PICKED = /^\s*([\w$]+)(?:\s*:\s*([\w$]+))?(?:\s*=[^,]*|\s*)$/;

/** X（到 end 为止）是不是整句本地换名、解构的右边：是的话给出种类、起的名字和名字在全文里的位置 */
function localAlias(text: string, at: number, end: number) {
  if (!/^\s*;/.test(text.slice(end, end + 20))) return undefined;
  const lead = at > 300 ? '' : '\n';
  const from = Math.max(0, at - 300) - lead.length;
  const found = LOCAL_ALIAS.exec(lead + text.slice(from + lead.length, at).trimEnd());
  const span = found?.indices?.[2];
  return found && span ? { kind: found[1], name: found[2], span: [from + span[0], from + span[1]] as [number, number] } : undefined;
}

/** 解构点名的几项（键和本地名）；不是解构回 undefined，有认不出的一项回 null */
function pickedOf(name: string | undefined) {
  if (!name?.startsWith('{')) return undefined;
  const out: { key: string; local: string }[] = [];
  for (const part of name.slice(1, -1).split(',')) {
    if (!part.trim()) continue;
    const e = PICKED.exec(part);
    if (!e) return null;
    out.push({ key: e[1], local: e[2] ?? e[1] });
  }
  return out;
}

type TextScan = { out: FileForms; spans: [number, number][]; follow: (b: Binding) => void };
/** 文字筛认一处 b（从 at 起）：合成件要 X.成员或点名解构，普通名字要本地换名或前后字样在放行名单里；认不出回 false */
function readAt(text: string, at: number, b: Binding, scan: TextScan) {
  let end = at + b.local.length;
  const members = scan.out.members.get(b.target + ' ' + b.name);
  const member = b.composite ? /^\??\.([A-Za-z_$][\w$]*)/.exec(text.slice(end, end + 80)) : null;
  if (member) {
    members?.add(member[1]);
    end += member[0].length;
  }
  const local = localAlias(text, at, end);
  // 换名、解构出来的名字在声明处出现的那一次不是在读它
  if (local) scan.spans.push(local.span);
  const picked = pickedOf(local?.name);
  if (b.composite && !member) {
    for (const p of picked ?? []) {
      members?.add(p.key);
      scan.follow({ local: p.local, target: b.target, name: b.name + '.' + p.key, composite: false, typeOnly: false });
    }
    return !!picked;
  }
  if (!local) return plainlyUsed(text, at, end, b.typeOnly && !b.composite);
  const name = member ? b.name + '.' + member[1] : b.name;
  if (picked === undefined) scan.follow({ ...b, local: local.name, name, composite: false, typeOnly: b.typeOnly || local.kind === 'type' });
  return true;
}

/**
 * 文字上一看就认得：每处 X 前后都在放行名单里（合成件每处都是 X.成员或点名解构），引基础的都是 import { }；本地换名、解构出来的
 * 名字接着认。看不准的回 undefined
 */
export function byText(file: string, text: string, input: SourceInput, rules: FormRules): FileForms | undefined {
  const { bindings, spans, locals, odd } = plainImports(file, text, input, rules);
  const inside = (at: number) => spans.some(([a, b]) => at >= a && at < b);
  const coreSpecs = [...text.matchAll(SPECS)].filter((m) => m[2].startsWith('.') && rules.isCore(input.resolve(file, m[2]) ?? ''));
  if (odd || LOCAL_EXPORT.test(text) || coreSpecs.some((m) => !inside(m.index))) return undefined;
  const body = spans.reduce((t, [a, b]) => t.slice(0, a) + ' '.repeat(b - a) + t.slice(b), text);
  if (mayBind(body, locals)) return undefined;
  const out: FileForms = { problems: [], members: new Map(), plainLines: new Set(spans.map(([a]) => lineAt(text, a))) };
  for (const b of bindings) if (b.composite) out.members.set(b.target + ' ' + b.name, new Set());
  const queue = [...bindings];
  const seen = new Set(bindings.map((b) => b.local));
  const follow = (b: Binding) => {
    if (!seen.has(b.local)) queue.push(b);
    seen.add(b.local);
  };
  for (let done = 0; done < queue.length; ) {
    const byLocal = new Map(queue.slice(done).map((b) => [b.local, b]));
    done = queue.length;
    const names = [...byLocal.keys()].map((n) => n.replace(/\$/g, '\\$')).join('|');
    for (const m of text.matchAll(new RegExp('(?:' + names + ')(?![\\w$])', 'g'))) {
      const b = byLocal.get(m[0]);
      if (b && !notARead(text, m.index, inside) && !readAt(text, m.index, b, { out, spans, follow })) return undefined;
    }
  }
  return out;
}
