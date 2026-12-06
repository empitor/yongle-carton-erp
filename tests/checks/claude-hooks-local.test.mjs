// 三家共用挡板里由“本机跑命令”的规矩变来的几条（技能 .claude/skills/local-commands/SKILL.md）：不跑 prettier、
// npx 不在项目外跑（会下载网上同名包）、自己写的脚本加载 server/ 前四个数据目录都指到临时目录（拦）；平时的命令照旧放行。
import { test as runTest } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempDisposableSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readToolCall } from '../../.claude/hooks/hook-input.mjs';
import { judge } from '../../.claude/hooks/protect-real-data.mjs';

// 钩子只在 Windows 开发机上用、按 Windows 的路径写法判断：别的系统上整份跳过
const test = process.platform === 'win32' ? runTest : runTest.skip;
const root = 'C:\\Users\\虚构用户\\Desktop\\纸箱厂管理软件';
const outside = 'C:\\Temp\\erp-x';
const bashAt = (cwd) => (command) => judge(readToolCall({ tool_name: 'Bash', tool_input: { command }, cwd }, root), [root]);
const bash = bashAt(root);
const decision = (result) => result?.decision ?? 'allow';
const decisions = (commands, run = bash) => commands.map((command) => [command, decision(run(command))]);
const all = (commands, want) => commands.map((command) => [command, want]);
/** 四个目录都指到临时目录 */
const sandbox = 'LOCALAPPDATA=/tmp/erp-x ERP_CONFIG_DIR=/tmp/erp-x/cfg DB_PATH=/tmp/erp-x/x.sqlite ERP_BACKUP_DIR=/tmp/erp-x/bak';

test('跑 prettier 的拦，提示照现有写法只排自己改的行', () => {
  const runs = [
    'npx prettier --write src/a.ts',
    'npx prettier -w .',
    'prettier --check src',
    'npm exec -- prettier --write src/a.ts',
    'node node_modules/prettier/bin/prettier.cjs --write src/a.ts',
    'cd src && npx prettier --write a.ts',
    '& npx.cmd prettier --write src\\a.ts',
    'git diff --name-only | xargs npx prettier --write',
  ];
  assert.deepEqual(decisions(runs), all(runs, 'deny'));
  assert.match(bash('npx prettier --write src/a.ts').reason, /只排自己改的/);
});

test('只是提到 prettier 的命令不拦', () => {
  const mentions = [
    'git grep -n prettier -- docs',
    'npm ls prettier',
    'echo "不用 prettier"',
    "cat > /tmp/erp-x/n.md <<'EOF'\nnpx prettier --write x\nEOF",
    'npx eslint src/a.ts --quiet',
  ];
  assert.deepEqual(decisions(mentions), all(mentions, 'allow'));
});

test('npx、npm exec 在项目外的目录里跑的拦，提示会下载网上同名包', () => {
  const away = ['npx tsc --noEmit', 'npx vite build --outDir dist2 --emptyOutDir', 'npm exec -- tsc --noEmit'];
  assert.deepEqual(decisions(away, bashAt(outside)), all(away, 'deny'));
  const cdAway = ['cd C:\\Temp\\erp-x && npx tsc --noEmit', 'cd /tmp && npx tsx a.ts', 'Set-Location C:\\Temp && npx eslint a.ts'];
  assert.deepEqual(decisions(cdAway), all(cdAway, 'deny'));
  assert.match(bashAt(outside)('npx tsc --noEmit').reason, /同名包/);
});

test('项目根目录、外壳工程目录和项目里的 npx 照常跑，项目外不用 npx 的命令不拦', () => {
  const home = [
    'npx tsc --noEmit',
    'npx vite build --outDir C:\\Temp\\erp-x\\dist --emptyOutDir',
    'npx eslint tests/checks --quiet',
    'cd apps/desktop && npx tauri info',
    'npm test -- tests/checks/claude-hooks-local.test.mjs',
    'npm run check',
  ];
  assert.deepEqual(decisions(home), all(home, 'allow'));
  assert.equal(decision(bashAt(root + '\\apps\\desktop')('npx tauri info')), 'allow');
  const away = ['git status', 'ls', 'node a.mjs', 'grep -rn npx .'];
  assert.deepEqual(decisions(away, bashAt(outside)), all(away, 'allow'));
});

test('node -e、tsx -e 加载 server/ 又没把四个目录都指到临时目录的拦', () => {
  const loads = [
    'node -e "import(\'./server/app.ts\')"',
    'npx tsx -e "import(\'./modules/core/server/storage/db.ts\')"',
    'node --import tsx -e "require(\'../server/database.ts\')"',
    '$env:LOCALAPPDATA = "C:\\Temp\\x"; npx tsx -e "import(\'./server/app.ts\')"',
  ];
  assert.deepEqual(decisions(loads), all(loads, 'deny'));
  assert.match(bash(loads[0]).reason, /ERP_BACKUP_DIR/);
  const fine = [
    sandbox + ' npx tsx -e "import(\'./server/app.ts\')"',
    'node -e "import(\'./src/a.ts\')"',
    'node -e "import(\'react-dom/server\')"',
    'node -e "console.log(1)"',
  ];
  assert.deepEqual(decisions(fine), all(fine, 'allow'));
});

test('自己写的脚本加载 server/：命令或脚本里没把四个目录都指到临时目录的拦', (t) => {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'erp-hooks-local-'));
  t.after(() => temp.remove());
  const script = (name, text) => {
    const file = join(temp.path, name);
    writeFileSync(file, text);
    return file.replaceAll('\\', '/');
  };
  const setsAll = ['LOCALAPPDATA', 'ERP_CONFIG_DIR', 'DB_PATH', 'ERP_BACKUP_DIR']
    .map((name) => `process.env.${name} = join(dir, '${name}');`)
    .join('\n');
  const statics = script('static.mts', "import { createApp } from '../../server/app.ts';\ncreateApp();\n");
  const absolute = script('absolute.mjs', "const db = await import('C:/x/纸箱厂管理软件/modules/core/server/storage/db.ts');\n");
  const lateEnv = script('late-env.mts', "import { createApp } from '../server/app.ts';\n" + setsAll + '\n');
  const dynamic = script('dynamic.mts', setsAll + "\nconst { createApp } = await import('../server/app.ts');\n");
  const frontEnd = script('front.mts', "import { a } from '../src/a.ts';\n");
  const mention = script('mention.mjs', "const note = \"import('../server/app.ts')\";\nconsole.log(note);\n");
  const denied = [
    'npx tsx ' + statics,
    'node --import tsx ' + statics,
    'node ' + absolute,
    'npx tsx ' + lateEnv,
  ];
  assert.deepEqual(decisions(denied), all(denied, 'deny'));
  assert.match(bash('npx tsx ' + statics).reason, /临时目录/);
  const allowed = [
    sandbox + ' npx tsx ' + statics,
    'npx tsx ' + dynamic,
    'npx tsx ' + frontEnd,
    'node ' + mention,
  ];
  assert.deepEqual(decisions(allowed), all(allowed, 'allow'));
});
