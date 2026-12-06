// doc-paths 的取数：文档里反引号写的一个路径或文件名落到仓库里哪些文件、“`文件` 的 `名字`”里的名字在不在那份文件里。
// 外壳自己的文档（apps/<外壳>/docs/）按外壳目录写路径，先按外壳目录找、再按项目根目录找。
import { readdirSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';

/** 光写文件名（或后半截路径）时，按这些扩展名认出它是个文件 */
const FILE_EXT =
  /\.(ts|tsx|mts|mjs|cjs|js|json|md|rs|kts|java|toml|ps1|sh|bat|cmd|sql|css|html|xml|nsh|yml|yaml|properties|lock|svg)$/;
/** 构建产物目录（和 file-size 检查认的一样），文档里写到的产物路径不查 */
const BUILD_OUTPUT = /(?:^|\/)(?:build|target|gen|\.gradle|\.kotlin)\//;

/** 写法示意（带 * < > { } …）、光写扩展名（`.ts`、`.test.mjs`）、Windows 写法、外网地址、服务器上的绝对路径、构建产物，不查 */
const notChecked = (token: string) =>
  /[*<>{}\\…]/.test(token) ||
  /^(?:\.(?:test|d|e2e))*\.[a-z]+$/.test(token) ||
  /^[a-z]+:\/\//i.test(token) ||
  token.startsWith('/') ||
  BUILD_OUTPUT.test(token);

/** 不进仓库的目录：依赖、构建产物（任何一层），和根目录下放数据、备份、打包结果的（.gitignore 挡着的；文档里写到的这些路径不查） */
const SKIPPED_DIRS = new Set(['node_modules', '.git', 'build', 'target', 'gen', '.gradle', '.kotlin']);
const SKIPPED_TOP = new Set(['data', 'backups', 'dist', 'output', 'coverage', '.cache']);
/** 智能体的工作区副本（.gitignore 挡着，每份是整个仓库，走进去会多走十几遍） */
const SKIPPED_PATHS = new Set(['.claude/worktrees']);
type Tree = { files: Set<string>; dirs: Set<string>; byName: Map<string, string[]> };
let tree: Tree | undefined;
/** 项目里的文件、目录（/ 分隔、相对项目根目录），文件另按文件名归拢。走一遍目录：git ls-files 在这台机器上一次要一秒多 */
function projectTree(): Tree {
  if (tree) return tree;
  const t: Tree = { files: new Set(), dirs: new Set(), byName: new Map() };
  const walk = (dir: string) => {
    for (const e of readdirSync(dir || '.', { withFileTypes: true })) {
      if (SKIPPED_DIRS.has(e.name) || (!dir && SKIPPED_TOP.has(e.name))) continue;
      const path = dir ? dir + '/' + e.name : e.name;
      if (SKIPPED_PATHS.has(path)) continue;
      if (e.isDirectory()) {
        t.dirs.add(path);
        walk(path);
      } else {
        t.files.add(path);
        t.byName.set(e.name, [...(t.byName.get(e.name) ?? []), path]);
      }
    }
  };
  walk('');
  return (tree = t);
}
/** 项目里有这个文件（不是目录） */
export const isFile = (path: string) => projectTree().files.has(path);
const exists = (path: string) => projectTree().files.has(path) || projectTree().dirs.has(path);

/** 外壳文档所在的外壳目录（apps/android/），别的文档是空串 */
const shellDir = (doc: string) => /^apps\/[^/]+\/(?=docs\/)/.exec(doc)?.[0] ?? '';

/**
 * 文档 doc 里反引号写的 token 落到哪些文件或目录：
 * kind 'path' 是按目录写的路径（第一段是项目根目录或外壳目录下真有的目录、文件），'file' 是光写文件名或后半截路径；
 * 不像路径、文件名的返回 undefined。found 为空就是找不到。
 */
export function locate(token: string, doc: string): { kind: 'path' | 'file'; found: string[] } | undefined {
  if (notChecked(token)) return undefined;
  const path = token.replace(/[#:].*$/, '').replace(/\/$/, '');
  const bases = shellDir(doc) ? [shellDir(doc), ''] : [''];
  if (path.includes('/') && bases.some((b) => exists(b + path.split('/')[0])))
    return { kind: 'path', found: bases.map((b) => b + path).filter(exists) };
  if (!FILE_EXT.test(path)) return undefined;
  const all = (projectTree().byName.get(posix.basename(path)) ?? []).filter((f) => f === path || f.endsWith('/' + path));
  const own = all.filter((f) => bases[0] && f.startsWith(bases[0]));
  return { kind: 'file', found: own.length ? own : all };
}

/** 文件内容，连同它 `export * from '…'` 转出去的那些（跟到底） */
const fileTexts = new Map<string, string>();
function textWithReexports(file: string, seen = new Set<string>()): string {
  if (seen.has(file)) return '';
  seen.add(file);
  const cached = fileTexts.get(file);
  if (cached !== undefined) return cached;
  const text = readFileSync(file, 'utf8');
  const forwarded = [...text.matchAll(/^export \* from '(\.[^']+)';?$/gm)].map((m) => {
    const target = posix.join(posix.dirname(file), m[1]);
    const real = [target, ...['.ts', '.tsx', '.mts'].map((e) => target.replace(/\.m?js$/, e))].find(isFile);
    return real ? textWithReexports(real, seen) : '';
  });
  const all = [text, ...forwarded].join('\n');
  fileTexts.set(file, all);
  return all;
}

/** “的”后面写的也是文件（“`a.ts` 的 `b.tsx`”）或带空格的，不当名字查 */
export const isName = (name: string) => !/\s/.test(name) && !name.includes('/') && !FILE_EXT.test(name);

/** 名字在这几份文件（任一份）里出现：去掉调用括号和类型参数；a.b 写法每一段都要在 */
export function mentions(files: string[], name: string) {
  const plain = name.replace(/<[^>]*>/g, '').replace(/\(.*\)$/, '');
  const parts = /^[\w$]+(?:\.[\w$]+)+$/.test(plain) ? plain.split('.') : [plain];
  return files.some((f) => {
    const text = textWithReexports(f);
    return parts.every((p) =>
      /^[\w$]+$/.test(p) ? new RegExp(`(?<![\\w$])${p.replace(/\$/g, '\\$')}(?![\\w$])`).test(text) : text.includes(p),
    );
  });
}
