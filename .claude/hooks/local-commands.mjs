// 本机跑命令的规矩里能机器判断的几条（规矩本身在技能 .claude/skills/local-commands/SKILL.md）：
// - 不跑 prettier（npx prettier、npm exec prettier、node 跑 node_modules/prettier/）；只提到它的（grep、echo、npm ls）不算。
// - npx、npm exec 只在项目里跑：当前目录（含同一条命令里先 cd 过去的）在项目外的拦，项目外找不到装好的包会下载网上同名包；
//   cd 的目标认不出的不判。
// - 加载 server/（含 modules/<模块>/server/）前四个数据目录都要指到临时目录：node -e、tsx -e 里的代码在这里判；
//   跑的脚本文件由 script-scan.mjs 的 serverLoadReason 判（用这里的 serverLoads、setsDataDirs）。
// 写进文件的 heredoc、here-string 正文不当命令（writableText）。protect-real-data.mjs 的 judge 经 rules.mjs 的 checkCommand 调用。
import { stepsWithDirs } from './data-commands.mjs';
import { absolute, norm, pathForms } from './paths.mjs';
import { commandName, commandSteps, programOf, writableText } from './shell-words.mjs';

const SKILL = '（技能 .claude/skills/local-commands/SKILL.md）';
const PRETTIER_REASON =
  '不用 prettier（会把整份文件重排）：照现有写法（单引号、行宽约 100）只排自己改的几行，用文件工具改' + SKILL + '。';
const NPX_REASON =
  '在项目外的目录跑 npx、npm exec 找不到项目装好的包，会去下载网上的同名包：回到项目根目录或外壳的工程目录（apps/desktop）里跑' +
  SKILL + '。';
export const SERVER_LOAD_REASON =
  '加载了 server/，却没把 LOCALAPPDATA、ERP_CONFIG_DIR、DB_PATH、ERP_BACKUP_DIR 四个都指到新建的临时目录，会读写本机真实数据和配置。' +
  '在同一条命令里先把四个都赋成临时目录（或在脚本里先赋好四个、再用 import() 加载）；跑测试用 npm test -- <文件>' + SKILL + '。';

const DATA_DIR_VARS = ['LOCALAPPDATA', 'ERP_CONFIG_DIR', 'DB_PATH', 'ERP_BACKUP_DIR'];
const COMMAND_ASSIGNS = DATA_DIR_VARS.map(
  (name) => new RegExp('(?:^|[\\s;&|("\'])(?:\\$env:)?' + name.toLowerCase() + '\\s*='),
);
/** 命令文字（norm 过的小写）里四个数据目录都赋了值（bash 的 X=…、PowerShell 的 $env:X = …） */
export const sandboxed = (text) => COMMAND_ASSIGNS.every((assign) => assign.test(text));

const SCRIPT_ASSIGNS = DATA_DIR_VARS.map(
  (name) => new RegExp('process\\.env(?:\\.' + name + '|\\[\\s*["\'`]' + name + '["\'`]\\s*\\])\\s*(?:\\?\\?|\\|\\|)?=(?!=)'),
);
/** 代码里给四个数据目录都赋了值：process.env.X = …，或 Object.assign(process.env, { X: … }) */
export const setsDataDirs = (text) =>
  SCRIPT_ASSIGNS.every((assign) => assign.test(text)) ||
  (/Object\.assign\(\s*process\.env\b/.test(text) && DATA_DIR_VARS.every((name) => new RegExp('\\b' + name + '\\s*:').test(text)));

/** 代码里加载模块的写法：第 1 组是 import(、require(、from、import（不带括号的是静态加载，先于脚本里的赋值执行），第 3 组是路径 */
const MODULE_LOAD = /\b(import\s*\(|require\s*\(|from|import(?=\s*["'`]))\s*(["'`])([^"'`\n]+)\2/g;
/** 相对、绝对、file: 写法里带 server/ 这一段的（react-dom/server 这类包名不算） */
const serverSpec = (spec) => {
  const path = norm(spec);
  return /^(?:\.{1,2}\/|\/|[a-z]:\/|file:)/.test(path) && /(?:^|\/)server\//.test(path);
};
/** 代码里加载 server/ 的那几处：[{ index, static }] */
export const serverLoads = (code) =>
  [...code.matchAll(MODULE_LOAD)]
    .filter((m) => serverSpec(m[3]))
    .map((m) => ({ index: m.index, static: !m[1].includes('(') }));

const RUNNERS = new Set(['node', 'tsx', 'bun', 'deno', 'ts-node']);
const EVAL = /^(?:-e|--eval|-p|--print)$/;

/** 一段里在 program 前面、启动它的 npx、npm exec、npm x */
function viaNpx(words, program) {
  const before = words.slice(0, program.word ? words.indexOf(program.word) : words.length);
  return before.some((word, i) => commandName(word) === 'npx' || (commandName(word) === 'npm' && ['exec', 'x'].includes(before[i + 1])));
}

const insideProject = (dir, roots) =>
  pathForms(absolute(dir, '.')).some((abs) => roots.some((root) => abs === root || abs.startsWith(root + '/')));

/** 本机跑命令的规矩：拦下的理由，没碰到返回空串。roots 是统一过的项目根目录 */
export function localCommandReason(command, roots, cwd) {
  const runnable = writableText(command);
  const text = norm(runnable);
  for (const { words } of commandSteps(text)) {
    const program = programOf(words);
    if (program.name === 'prettier') return PRETTIER_REASON;
    if (!RUNNERS.has(program.name)) continue;
    if (program.rest.some((word) => /node_modules\/prettier\//.test(word))) return PRETTIER_REASON;
    const code = program.rest.find((word, i) => i > 0 && EVAL.test(program.rest[i - 1]));
    if (code && serverLoads(code).length && !sandboxed(text)) return SERVER_LOAD_REASON;
  }
  for (const step of stepsWithDirs(norm(runnable, true), cwd)) {
    if (step.unknownDir || !viaNpx(step.words, programOf(step.words))) continue;
    if (!insideProject(step.cwd, roots)) return NPX_REASON;
  }
  return '';
}
