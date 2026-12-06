// 扫命令读进来用的文件内容（protect-real-data.mjs 的 judge 调用；哪些文件、怎么用由 file-feeds.mjs 认）：
// - 跑的脚本、交给解释器的文件：shell 脚本（sh/bash x、powershell -File x.ps1、& ./x.ps1、cmd /c x.cmd、./x.sh、. x、
//   cat x | sh、Get-Content x | iex）全文当命令文字，照命令行的规矩判（拦），另查连正式实例、启停正式服务、停本机正式实例、
//   连真实模型、审批清单里的命令（问）；代码脚本（node/tsx/deno/bun/python 跑 .js/.mjs/.ts/.mts/.py）只看写死的：删、写、
//   改名、复制文件的调用里写死的路径，exec/spawn/os.system 里写死的命令文字（拦、问），全文提到正式实例地址的（问），
//   加载 server/ 却没把四个数据目录指到临时目录的（拦，serverLoadReason）。
//   拼出来的路径、import 进来的文件、动态拼的命令不看（要真跑才知道）。
// - 交给别的程序当参数、地址的文件（xargs curl < f、curl -K f、cat f | xargs curl）：内容提到正式实例地址的问。
// - 写进会被执行的文件（脚本、$PROFILE、.git/hooks/，同一条命令里写完又拿去跑的不看扩展名）的内容（含 heredoc 正文）
//   连正式实例、跑审批清单里的命令的，问；会构建到 dist 的，拦（写完再跑时脚本还不在，扫不到）。
// 项目根目录里 git 跟踪着、和 HEAD 一样没改过的脚本不扫（经过审查；npm run 跑的本来也不经这里）；读不到、超过 1 MB 的不扫。
// 脚本里写死的相对路径按这条命令的当前目录解析（脚本里自己 chdir 的认不出）。
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { fileFeeds } from './file-feeds.mjs';
import { EXECUTABLE_TARGET, commandInstanceReason, officialInstanceReason } from './instance.mjs';
import { SERVER_LOAD_REASON, sandboxed, serverLoads, setsDataDirs } from './local-commands.mjs';
import { DATA_RULE, dataReason, norm, normRoot, pathForms, protectedDataDir, resolveArg, sweepsData } from './paths.mjs';
import { BUILD_REASON, askReason, buildsDist, checkCommand, commandAskReason, commandWriteTargets, lockedReason } from './rules.mjs';
import { commandWrites } from './shell-words.mjs';
import { expand, variableValues } from './variables.mjs';

const MAX_SIZE = 1024 * 1024;

/**
 * 代码里删、写、改名、复制文件的调用，写死的第一个参数（第 3 组）和复制、改名写死的第二个参数（第 5 组）；
 * 第 1 组是函数名（rm 一类的另看会不会连带整个目录）。
 */
const CODE_CALL = new RegExp(
  '\\b(rmsync|rmdirsync|unlinksync|rm|rmdir|unlink|writefilesync|appendfilesync|writefile|appendfile|truncatesync|truncate' +
    '|createwritestream|renamesync|rename|cpsync|cp|copyfilesync|copyfile|writealltext|writeallbytes|writealllines|appendalltext' +
    '|os\\.remove|os\\.unlink|os\\.rmdir|os\\.removedirs|shutil\\.rmtree|shutil\\.move|shutil\\.copy\\w*)' +
    '\\s*\\(\\s*(["\'`])([^"\'`$\\n{}]+)\\2(?:\\s*,\\s*(["\'`])([^"\'`$\\n{}]+)\\4)?',
  'gi',
);
const PY_PATH_CALL = /\bpath\s*\(\s*(["'])([^"'$\n]+)\1\s*\)\s*\.(unlink|rmdir|write_text|write_bytes)\s*\(/gi;
const PY_OPEN_WRITE = /\bopen\s*\(\s*(["'])([^"'$\n]+)\1\s*,\s*(?:mode\s*=\s*)?["'][rbt]*[wax+]/gi;
const DELETES = /^(?:rmsync|rmdirsync|unlinksync|rm|rmdir|unlink|os\.remove|os\.unlink|os\.rmdir|os\.removedirs|shutil\.rmtree|unlink)$/i;
const EXEC_CALL =
  /\b(?:execsync|exec|spawnsync|execfilesync|os\.system|subprocess\.(?:run|call|check_call|check_output|popen))\s*\(\s*(["'`])([^"'`$\n{}]+)\1/gi;
const SWEEP_REASON = '脚本里会连带真实业务数据目录 data/、backups/ 一起删掉（项目根目录或它的上级）' + DATA_RULE;

/** 在项目根目录里、git 跟踪着、和 HEAD 一样没改过 */
function cleanInProject(file, rawRoots) {
  const forms = pathForms(file);
  const root = rawRoots.find((raw) => forms.some((abs) => abs.startsWith(normRoot(raw) + '/')));
  if (!root) return false;
  try {
    const status = execFileSync('git', ['-C', root, 'status', '--porcelain', '--ignored', '--', file], {
      encoding: 'utf8',
      timeout: 3000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return status.trim() === '';
  } catch {
    return false;
  }
}

/** 从 start 的引号起，字符串结束后的位置（认反斜杠转义；单双引号的到行尾也算结束） */
function stringEnd(text, start) {
  const quote = text[start];
  for (let i = start + 1; i < text.length; i++) {
    if (text[i] === '\\') i += 1;
    else if (text[i] === quote) return i + 1;
    else if (quote !== '`' && text[i] === '\n') return i;
  }
  return text.length;
}

/** 正则字面量结束后的位置（认转义和 [...]，到行尾也算结束） */
function regexEnd(text, start) {
  let inClass = false;
  for (let i = start + 1; i < text.length; i++) {
    if (text[i] === '\\') i += 1;
    else if (text[i] === '[') inClass = true;
    else if (text[i] === ']') inClass = false;
    else if (text[i] === '/' && !inClass) return i + 1;
    else if (text[i] === '\n') return i;
  }
  return text.length;
}

/**
 * 代码里哪些位置是代码本身（不在字符串、模板串、正则、注释里）：粗略的词法，JS 认行注释、块注释和正则，python 认 # 和三引号。
 * 测试和探针把整条命令写在字符串里，那些字符串里的调用不算。
 */
function codePositions(text, python) {
  const code = new Uint8Array(text.length);
  let previous = '';
  for (let i = 0; i < text.length; ) {
    const pair = text.slice(i, i + 2);
    const triple = text.slice(i, i + 3);
    let end = -1;
    if (!python && pair === '//') end = text.indexOf('\n', i);
    else if (!python && pair === '/*') end = text.indexOf('*/', i + 2) + 2;
    else if (python && text[i] === '#') end = text.indexOf('\n', i);
    else if (python && (triple === "'''" || triple === '"""')) end = text.indexOf(triple, i + 3) + 3;
    else if (text[i] === '"' || text[i] === "'" || text[i] === '`') end = stringEnd(text, i);
    else if (!python && text[i] === '/' && /^$|[(,=:[!&|?{};+\-*%<>~^]/.test(previous)) end = regexEnd(text, i);
    if (end !== -1) {
      i = end <= i ? text.length : end;
      previous = '"';
      continue;
    }
    code[i] = 1;
    if (!/\s/.test(text[i])) previous = text[i];
    i += 1;
  }
  return code;
}

/** 代码脚本里写死的路径和命令：拦下的理由（只看写在代码里的调用，字符串、注释里提到的不算） */
function codeReason(text, roots, cwd, python) {
  const code = codePositions(text, python);
  const inCode = (m) => code[m.index] === 1;
  const judgePath = (path, deletes) => {
    const forms = pathForms(resolveArg(cwd, path));
    const dir = forms.map((abs) => protectedDataDir(abs, roots)).find(Boolean);
    if (dir) return dataReason(dir);
    if (deletes && forms.some((abs) => sweepsData(abs, roots))) return SWEEP_REASON;
    return lockedReason(path, roots, cwd);
  };
  for (const m of [...text.matchAll(CODE_CALL)].filter(inCode)) {
    const reason = judgePath(m[3], DELETES.test(m[1])) || (m[5] ? judgePath(m[5], false) : '');
    if (reason) return reason;
  }
  for (const m of [...text.matchAll(PY_PATH_CALL)].filter(inCode)) {
    const reason = judgePath(m[2], /^(?:unlink|rmdir)$/i.test(m[3]));
    if (reason) return reason;
  }
  for (const m of [...text.matchAll(PY_OPEN_WRITE)].filter(inCode)) {
    const reason = judgePath(m[2], false);
    if (reason) return reason;
  }
  for (const m of [...text.matchAll(EXEC_CALL)].filter(inCode)) {
    const reason = checkCommand(m[2], roots, cwd);
    if (reason) return reason;
  }
  return '';
}

/** shell 脚本全文当命令：点名碰真实数据、连带整个目录、写锁定文件的拦 */
function shellReason(text, roots, cwd) {
  return checkCommand(text, roots, cwd) ||
    commandWriteTargets(text, cwd).map((path) => lockedReason(path, roots, cwd)).find(Boolean) || '';
}

/** 读不到、不是文件的（含写法不合法、权限不够）都当没有 */
function fileSize(file) {
  try {
    const stat = statSync(file, { throwIfNoEntry: false });
    return stat?.isFile() ? stat.size : -1;
  } catch {
    return -1;
  }
}

/** 文件内容；读不了的（被占用、权限不够）返回 null，当没有这个文件，不让整个挡板出错放行 */
function readText(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

/**
 * 命令读进来用的文件里读得到的：[{ path（原样写法）, kind, text }]。kind 见 file-feeds.mjs；当脚本用的、
 * 在项目里 git 跟踪着没改过的跳过（当数据用的照读）。rawRoots 是原样的根目录（给 git -C 用）。
 * judge 读一次，拦（scriptReason）、问（scriptAskReason）两遍判断共用。
 */
export function readFeeds(command, rawRoots, cwd, powershell = false) {
  if (!command || typeof command !== 'string') return [];
  const values = variableValues(norm(command), cwd, norm(command, true));
  const seen = new Set();
  const feeds = [];
  for (const { word, kind } of fileFeeds(command, powershell)) {
    for (const path of expand(word, (name) => values.get(name.toLowerCase())) ?? []) {
      const file = resolveArg(cwd, path);
      // 真实数据目录里的不读（cd src && sh data/x 这类按原目录解析时会指到那里）
      if (pathForms(file).some((abs) => protectedDataDir(abs, rawRoots.map(normRoot)))) continue;
      const size = fileSize(file);
      if (seen.has(kind + file) || size < 0 || size > MAX_SIZE) continue;
      seen.add(kind + file);
      if (kind !== 'data' && cleanInProject(file, rawRoots)) continue;
      const text = readText(file);
      if (text !== null) feeds.push({ path, kind, text });
    }
  }
  return feeds;
}

/** 命令里跑的脚本、交给解释器的文件（readFeeds 读到的）：照上面的规矩扫，拦下的理由带上是哪个脚本。roots 是统一过的根目录。 */
export function scriptReason(feeds, roots, cwd) {
  for (const { path, kind, text } of feeds) {
    const reason = kind === 'code' ? codeReason(text, roots, cwd, /\.py$/i.test(path))
      : kind === 'data' ? '' : shellReason(text, roots, cwd);
    if (reason) return '脚本 ' + path + ' 里：' + reason;
  }
  return '';
}

/**
 * 命令跑的代码脚本（readFeeds 读到的，python 除外）在代码里加载 server/，命令又没把四个数据目录都指到临时目录：拦下的理由。
 * 脚本自己给四个都赋了值、只用 import()、require() 加载的放行（静态 import 先于赋值执行，不算）。
 */
export function serverLoadReason(feeds, command) {
  if (sandboxed(norm(command))) return '';
  for (const { path, kind, text } of feeds) {
    if (kind !== 'code' || /\.py$/i.test(path)) continue;
    const code = codePositions(text, false);
    const loads = serverLoads(text).filter(({ index }) => code[index] === 1);
    if (loads.length && (loads.some((load) => load.static) || !setsDataDirs(text)))
      return '脚本 ' + path + ' 里：' + SERVER_LOAD_REASON;
  }
  return '';
}

/** 一段命令文字要问的：连正式实例、启停正式服务、审批清单里的、停本机正式实例、连真实模型 */
const commandAsk = (text, root, cwd, powershell) =>
  commandInstanceReason(text, cwd, powershell) || askReason(text, root) || commandAskReason(text);

/** 代码脚本要问的：全文提到正式实例地址、正式服务，或 exec/spawn 里写死的命令要问 */
function codeAskReason(text, root, cwd) {
  const direct = officialInstanceReason(text);
  if (direct) return direct;
  for (const m of text.matchAll(EXEC_CALL)) {
    const reason = commandAsk(m[2], root, cwd, false);
    if (reason) return reason;
  }
  return '';
}

/**
 * 命令读进来用的文件（readFeeds 读到的）要问的：脚本里要连正式实例、启停正式服务、跑审批清单里的命令，
 * 当参数、地址用的文件里有正式实例地址。root 读审批清单用，理由带上是哪个文件。
 */
export function scriptAskReason(feeds, root, cwd) {
  for (const { path, kind, text } of feeds) {
    const reason = kind === 'data' ? officialInstanceReason(text)
      : kind === 'code' ? codeAskReason(text, root, cwd)
        : commandAsk(text, root, cwd, kind === 'powershell');
    if (reason) return (kind === 'data' ? '从文件 ' : '脚本 ') + path + ' 里：' + reason;
  }
  return '';
}

/**
 * 写进会被执行的文件（脚本、$PROFILE、.git/hooks/，或同一条命令里写完又拿去跑的）的内容要连正式实例、启停正式服务、
 * 跑审批清单里的命令：要用户确认的理由。内容看整条命令（含 heredoc、here-string 正文）和里面引号包住的文字（echo 'git push' > x.sh）。
 */
export function scriptWriteReason(command, root, cwd, powershell = false) {
  const written = writtenScript(command, cwd, powershell);
  if (!written) return '';
  const reason = officialInstanceReason(command) ||
    written.texts.map((text) => askReason(text, root) || commandAskReason(text)).find(Boolean);
  return reason ? '要写进 ' + written.target + ' 的内容里：' + reason : '';
}

/** 写进会被执行的文件的内容会构建到 dist（echo "npm run build" > b.sh && sh b.sh、> b && sh b）：拦下的理由 */
export function scriptBuildReason(command, cwd, powershell = false) {
  const written = writtenScript(command, cwd, powershell);
  return written?.texts.some(buildsDist) ? '要写进 ' + written.target + ' 的内容里：' + BUILD_REASON : '';
}

/**
 * 命令写进会被执行的文件时：{ target, texts（整条命令和里面引号包住的文字） }，不写返回 null。会被执行的：扩展名是脚本的、
 * $PROFILE、.git/hooks/ 下的，和同一条命令里又拿去当命令、代码跑的（> b && sh b、> b.txt; cat b.txt | sh，不看扩展名）。
 */
function writtenScript(command, cwd = '.', powershell = false) {
  if (!command || typeof command !== 'string') return null;
  const where = (path) => pathForms(resolveArg(cwd, path));
  const ran = new Set(fileFeeds(command, powershell).filter(({ kind }) => kind !== 'data').flatMap(({ word }) => where(word)));
  const target = commandWrites(command).find((path) =>
    EXECUTABLE_TARGET.test(norm(path)) || where(path).some((abs) => ran.has(abs)));
  if (!target) return null;
  const quoted = [...command.matchAll(/"([^"]*)"|'([^']*)'/g)].map((m) => m[1] ?? m[2]);
  return { target, texts: [command, ...quoted] };
}
