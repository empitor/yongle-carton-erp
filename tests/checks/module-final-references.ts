// 按终态查共用模块的出口和服务端允许引用的模块。已有引用记在对应基线，只许减少。
// 新引用应走对方共用出口。服务端需要未登记模块的能力时，通过已登记的接口或由模块登记实现。
import type { Violation } from './module-baseline.js';
import { finalModuleOf, isEntry } from './module-map.js';
import { all, isCode, isServerPath, isSharedPath, refsOf, type Ref } from './module-refs.js';

export function sharedEntryViolations(file: string, refs: Ref[] = refsOf(file)): Violation[] {
  const from = finalModuleOf(file);
  if (!from || !isSharedPath(file)) return [];
  return refs.flatMap(({ target, line, how }) => {
    if (!target || !isCode(target) || !isSharedPath(target)) return [];
    const to = finalModuleOf(target);
    if (!to || to === from) return [];
    if (isEntry(target) && (how === 'import' || how === 'import()')) return [];
    return [{ module: from.name, file, line, what: `绕过${to.name}的共用出口，引用 ${target}` }];
  });
}

export function serverUseViolations(file: string, refs: Ref[] = refsOf(file)): Violation[] {
  const from = finalModuleOf(file);
  if (!from || !isServerPath(file) || from.uses.includes('*')) return [];
  return refs.flatMap(({ target, line }) => {
    if (!target || !isCode(target)) return [];
    const to = finalModuleOf(target);
    if (!to || to === from || to.layer === 0 || from.uses.includes(to.name)) return [];
    return [{ module: from.name, file, line, what: `引用终态 uses 未登记的${to.name}：${target}` }];
  });
}

export const projectSharedEntryViolations = () => all.filter(isSharedPath).flatMap((file) => sharedEntryViolations(file));
export const projectServerUseViolations = () => all.filter(isServerPath).flatMap((file) => serverUseViolations(file));
