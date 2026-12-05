// patch-server.mjs 里测试用到的那部分的类型（tests/release/patch-and-package.test.ts）。
/** 程序清单范围内没纳入 git 的、被 .gitignore 忽略的文件 */
export type Stray = { untracked: string[]; ignored: string[] };
/** 服务器上应用补丁的脚本，三个一起上传 */
export const applyScripts: string[];
export function resultCheckHint(host: string, id: string): string[];
export function localManifest(root: string, scope: string[]): Map<string, Buffer>;
export function strayFiles(root: string, scope: string[]): Stray;
export function strayProblems(stray: Stray): string[];
export function contentProblems(manifest: Map<string, Buffer>): string[];
export function distManifest(dir: string): Map<string, Buffer>;
export function trackedFiles(root: string, scope: readonly string[]): { mode: string; stage: string; path: string }[];
