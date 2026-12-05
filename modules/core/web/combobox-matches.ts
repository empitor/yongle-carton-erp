export type ComboOption = { value: string; label: string; hint?: string; keywords?: string };

/** 列表最多画这么多项，选项再多也不卡；其余的靠搜索找到 */
const SHOWN = 50;

/**
 * 可搜索下拉列表里画哪些项、打开或改了搜索字时先指着哪一项（start，matches 里的下标）。
 * 没打字：指着当前选中的那项（没选或选的不在选项里就第一项）；当前值排在 50 条以后，画以它为中间的 50 条，
 * before、after 是前后各还有几项没画。打了字：照字筛，画前 50 条，指着第一条匹配。
 */
export function comboMatches(options: ComboOption[], query: string, value: string) {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const all = options.filter((o) => {
    const text = (o.label + ' ' + (o.hint || '') + ' ' + (o.keywords || '')).toLowerCase();
    return terms.every((t) => text.includes(t));
  });
  const at = terms.length ? -1 : all.findIndex((o) => o.value === value);
  const from = at < SHOWN ? 0 : Math.min(at - SHOWN / 2, all.length - SHOWN);
  const matches = all.slice(from, from + SHOWN);
  return { matches, before: from, after: all.length - from - matches.length, start: Math.max(at - from, 0) };
}
