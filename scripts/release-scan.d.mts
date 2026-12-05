// release-scan.mjs 里测试用到的那部分的类型（tests/release/patch-and-package.test.ts）。
/** 检查整包暂存目录，返回问题 */
export function scanTree(root: string): string[];
/** 检查“相对路径 → 内容”的文件清单，返回问题 */
export function scanFileList(entries: Map<string, Buffer>): string[];
