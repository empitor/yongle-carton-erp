---
name: local-commands
description: 在本机跑命令、写脚本、搜代码、复制或改文件时照着做：搜哪些目录、复制和同步怎么点名、脚本加载 server/ 前把数据目录指到临时目录、不用 prettier、换行照原样、Git Bash 吃反斜杠、npx 在哪跑。在本机跑命令、写脚本、搜代码、复制或改文件之前使用。
---

# 本机跑命令

标了“挡板拦”的，三家（Claude Code、Codex、Antigravity）共用的挡板会拦下并提示改法（`.claude/hooks/local-commands.mjs`、`.claude/hooks/data-commands.mjs`），其余的挡板判断不了，靠自己守。

## 搜代码

- 搜代码限 `modules/ server/ shared/ src/ tests/ scripts/ docs/`；查文档里的引用用 `git grep`（可搜全仓库）。

## 复制、搬动、同步

- 只用点名的目录：不以项目根目录或没写明的当前目录为来源（挡板拦），复制用变量时先打印来源和去向再动手。

## 写脚本

- 自己写的脚本加载 `server/`（含 `modules/<模块>/server/`）之前，把 `LOCALAPPDATA`、`ERP_CONFIG_DIR`、`DB_PATH`、`ERP_BACKUP_DIR` 都指到新建的临时目录：在同一条命令里先赋好四个，或在脚本里先赋好四个再用 `import()` 加载（静态 `import` 先于赋值执行，不算）。`node -e`、跑草稿里的脚本没指的挡板拦；拼出来的路径、写完马上跑的脚本挡板看不到。
- 跑测试用 `npm test -- <文件>`，不直接 `node --test`（挡板拦）。

## 改文件

- 不用 prettier（挡板拦）：照现有写法（单引号、行宽约 100），只排自己改的几行。
- 换行有 CRLF 有 LF：改文件用文件工具；用脚本改时照原换行写回。

## 命令行

- Git Bash 会吃反斜杠：带正则、反斜杠、反引号、`$(…)` 的文字写成草稿目录里的文件，再 `node <文件>` 跑。
- `npx` 只在项目根目录或两个外壳的工程目录里跑：项目外的目录找不到装好的包，会下载网上的同名包（挡板拦）。挡板不看装没装依赖：Git 单独工作区没有 `node_modules` 时在项目里跑也会下载，先接上依赖再跑。
