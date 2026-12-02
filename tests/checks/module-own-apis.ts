import { isWebPath } from './module-refs.js';
/**
 * 按终态检查：页面只请求自己模块的地址（终态登记在 tests/checks/module-map.ts 的 finalModules、apiOwners）。
 * 拦什么：src/ 下每个文件（含基础 modules/core/web/、装配 src/ 根目录与 src/mobile/）发出的后端请求，
 * 地址的终态主人（tests/checks/module-map.ts 的 apiOwner(path, 'final')）不是文件所属终态模块就记一条。
 * 没登记主人的地址不在这里报（tests/checks/module-api-owners.test.ts 已经拦）。
 * 地址怎么取和 module-api-owners 同一套（apiScanner）：不在请求函数里、单写成 '/api/…' 的字符串也按请求算。
 * 为什么：前端按终态分模块后，要别的模块的数据走对方前端出口或插槽服务，不直接跨模块请求后端地址。
 * 被拦了先想：把跨模块请求挪到目标模块的前端出口或 modules/core/web/slots.tsx 服务接口；
 * 还没搬的旧代码先走基线（不往基线加新条），修掉后跑 npm run modules:baseline -- --update 改小基线。
 * 例外登记在 tests/checks/module-baseline/own-apis.json（只许变小，清零即修完）。
 */
import { readFileSync } from 'node:fs';
import { type Violation } from './module-baseline.js';
import { apiOwner, apiOwners, finalModuleOf } from './module-map.js';
import { all } from './module-refs.js';
import { apiScanner, type ApiRef } from './module-boundaries-api.js';

export type OwnApiScanner = ReturnType<typeof apiScanner>;

/** 建一台按 apiOwners 全部前缀取前端请求地址的扫描器（用完必须调 release()） */
export const createOwnApiScanner = (): OwnApiScanner => apiScanner(apiOwners.map((o) => o.prefix));

/** 纯判定函数：给文件名和取出的请求地址，返回所有跨终态模块的违规项 */
export function ownApiViolations(file: string, refs: readonly Pick<ApiRef, 'path' | 'line'>[]): Violation[] {
  const mod = finalModuleOf(file);
  if (!mod) throw new Error(file + ' 没有落进 tests/checks/module-map.ts 的终态模块');
  const out: Violation[] = [];
  for (const r of refs) {
    const owner = apiOwner(r.path, 'final');
    if (!owner || owner === mod.name) continue;
    out.push({ module: mod.name, file, line: r.line, what: `请求 ${r.path}（${owner}）` });
  }
  return out;
}

/** 扫描全项目 src/ 下的源码文件，返回所有不合规的请求；不传 scanner 时自建并在结束后 release() */
export function scanOwnApis(scanner?: OwnApiScanner): Violation[] {
  const api = scanner ?? createOwnApiScanner();
  try {
    const out: Violation[] = [];
    for (const f of all.filter((x) => isWebPath(x) && /\.tsx?$/.test(x))) {
      out.push(...ownApiViolations(f, api.refs(f, readFileSync(f, 'utf8'))));
    }
    return out;
  } finally {
    if (!scanner) api.release();
  }
}
