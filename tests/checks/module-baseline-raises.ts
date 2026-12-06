// 出口基线里用户批准抬上限的登记（数据在 module-baseline/export-registrations.json，docs/架构/模块规则.md）：
// 登记本身对不对、什么时候过期。按登记换算上限、和主线比在 module-baseline.ts。
import type { ExportMigration, TrustedBaseline } from './module-baseline.js';

/**
 * 用户批准抬高一个模块出口上限的登记（docs/架构/模块规则.md）：approved 写用户原话和日期（如“用户 2026-12-06：可以，抬到 6”）。
 * 只在主线基线里这个模块还小于 to 时生效，把这个模块的有效上限当成 to；每条主线都已 >= to（合进去了）就报过期，要删掉。
 */
export type ApprovedRaise = { readonly module: string; readonly to: number; readonly approved: string };

/** 核对批准登记自身合法：approved 不能空，一个模块只许一条，不和迁移表同一模块重叠 */
export function validateRaises(raises: readonly ApprovedRaise[], migrations: readonly ExportMigration[]) {
  const migrated = new Set(migrations.flatMap((m) => [...Object.keys(m.from), ...Object.keys(m.to)]));
  const seen = new Set<string>();
  for (const r of raises) {
    if (!r.approved.trim()) throw new Error('批准抬上限的 ' + r.module + ' 没写用户原话（approved 不能空）');
    if (seen.has(r.module)) throw new Error('批准抬上限里模块 ' + r.module + ' 出现了不止一次，每家只许一条');
    if (migrated.has(r.module)) throw new Error('批准抬上限的 ' + r.module + ' 也在出口迁移里，同一个模块只许走一条');
    seen.add(r.module);
  }
}

/** 批准抬上限过期了：主线上登记过的基线（main、origin/main 里有的）这家都已到 to，报出来让人从登记里删掉 */
export function staleRaises(trusted: TrustedBaseline[], raises: readonly ApprovedRaise[]): string[] {
  const present = trusted.filter((t): t is Extract<TrustedBaseline, { state: 'present' }> => t.state === 'present');
  if (!present.length) return [];
  return raises
    .filter((r) => present.every((t) => (t.baseline.counts?.[r.module] ?? 0) >= r.to))
    .map((r) => '用户批准抬上限的 ' + r.module + ' → ' + r.to + ' 已生效（' + present.map((t) => t.ref).join('、') + ' 都已是 ' + r.to +
      ' 以上）：从 approvedRaises 删掉');
}
