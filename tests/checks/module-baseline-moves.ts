// 模块基线的文件搬家表（docs/架构/模块规则.md“终态登记和按终态查的检查”）：文件整个搬了家、违规原样跟着走时，
// 主线（main、origin/main）上的基线还记着旧路径，按“文件 + 违反什么”配对会把同一条存量当成新出现的。
// 这里逐个文件登记旧路径 → 新路径，读主线基线和更新前的工作区基线时把这几个文件的条目改记到新路径再比：
// - 只改记在哪个文件，违反什么和条数都不动，所以不会放宽；没登记的文件照旧按原路径比。
// - 只登记一对一整文件搬家（第 9 批搬进 modules/ 的冻结映射里、搬完还有存量的那几个文件）；拆开、合并、改写过的文件不登记，
//   那些违规在新文件里算新出现的，改代码。
// - 旧路径必须已经不在、新路径必须在（movesProblems 查），新路径的存量修完了就从表里删（tests/checks/module-baseline.test.ts 守）；
//   合进主线后主线记的就是新路径，表自动失效。
import { existsSync } from 'node:fs';
import type { Baseline, TrustedBaseline } from './module-baseline.js';

export type BaselineMove = { readonly from: string; readonly to: string };

/** 第 9 批：server/、shared/ 下按模块搬进 modules/<模块>/{server,shared,schema}/ 的文件里，搬完还记着存量的 */
const moved: readonly (readonly [from: string, to: string])[] = [];
export const baselineMoves: readonly BaselineMove[] = moved.map(([from, to]) => ({ from, to }));

/** 表自己对得上：旧路径不重复、新旧不同、不接力（新路径不能又是别的旧路径） */
function checkedMoves(moves: readonly BaselineMove[]) {
  const to = new Map<string, string>();
  for (const m of moves) {
    if (m.from === m.to) throw new Error('基线搬家表里 ' + m.from + ' 新旧路径一样');
    if (to.has(m.from)) throw new Error('基线搬家表里 ' + m.from + ' 登记了不止一次');
    to.set(m.from, m.to);
  }
  for (const m of moves) if (to.has(m.to)) throw new Error('基线搬家表里 ' + m.to + ' 又被当成旧路径，不许接力搬');
  return to;
}

/** 基线里登记了旧路径的条目改记到新路径；只改 file，别的不动 */
export function movedBaseline(baseline: Baseline, moves: readonly BaselineMove[] = baselineMoves): Baseline {
  const to = checkedMoves(moves);
  return { ...baseline, entries: baseline.entries.map((v) => ({ ...v, file: to.get(v.file) ?? v.file })) };
}

/** 主线上读到的基线按搬家表换到新路径；没有、读不出来的原样返回 */
export const movedTrusted = (t: TrustedBaseline, moves: readonly BaselineMove[] = baselineMoves): TrustedBaseline =>
  t.state === 'present' ? { ...t, baseline: movedBaseline(t.baseline, moves) } : t;

/** 表和实际文件对得上：旧路径已经不在、新路径在；exists 默认看工作区 */
export function movesProblems(moves: readonly BaselineMove[] = baselineMoves, exists = existsSync): string[] {
  checkedMoves(moves);
  return moves.flatMap((m) => [
    ...(exists(m.from) ? [m.from + ' 还在：基线搬家表只登记已经整个搬走的文件'] : []),
    ...(exists(m.to) ? [] : [m.to + ' 不在：基线搬家表的新路径要是现在真有的文件']),
  ]);
}
