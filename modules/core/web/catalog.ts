export type CatalogOptions = { all?: boolean };
type Scope = { archived?: 'all' };
export type CatalogReaders<T> = { [K in keyof T]: (scope: Scope) => Promise<T[K]> };

/** 按需并行读取，地址和查询参数由各模块提供。 */
export async function readCatalog<T, K extends keyof T>(
  readers: CatalogReaders<T>, keys: readonly K[], { all }: CatalogOptions = {},
): Promise<Pick<T, K>> {
  const scope: Scope = all ? { archived: 'all' } : {};
  const lists: Partial<T> = {};
  await Promise.all(keys.map(async (key) => { lists[key] = await readers[key](scope); }));
  if (!hasEntries(lists, keys)) throw new Error('档案清单没读全，请刷新页面再试。');
  return lists;
}

function hasEntries<T, K extends keyof T>(lists: Partial<T>, keys: readonly K[]): lists is Partial<T> & Pick<T, K> {
  return keys.every((key) => lists[key] !== undefined);
}
