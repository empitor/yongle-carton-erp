import { useMemo, useRef, useState } from 'react';
/** [档案, 是否必须是本次业务版本之后读到的]。只显示名称和单号的地方用以前读过的就够了。 */
export type CatalogNeed<K> = [K, boolean];
/** 读到的几份清单，和各自是在哪个业务版本读的（两份按同样的键记） */
type Entries<T> = { values: Partial<T>; revisions: Partial<Record<keyof T, number>> };
type Pending = { revision: number; promise: Promise<unknown> };
const emptyEntries = <T>(): Entries<T> => ({ values: {}, revisions: {} });
function sameEntries<T>(a: Entries<T>, b: Entries<T>) {
  if (Object.keys(a.values).length !== Object.keys(b.values).length) return false;
  for (const key in a.values) {
    if (a.values[key] !== b.values[key] || a.revisions[key] !== b.revisions[key]) return false;
  }
  return true;
}
const hasEntry = <T, K extends keyof T>(entries: Entries<T>, key: K, fresh: boolean, revision: number) =>
  entries.values[key] !== undefined && (!fresh || entries.revisions[key] === revision);

/**
 * 档案按需读取并缓存：业务变化（revision 变了）后旧值仍可用来显示名称，要最新的时再读。同一份档案同时只读一次。
 * all：连同已归档的一起读（换了就整份重读）。given：调用方手里已经有的清单（生产任务列表本身就是任务清单），不再读。
 */
export function useCatalog<T>({ all, revision, given, defaults, read }: {
  all: boolean;
  revision: number;
  given?: Partial<T>;
  defaults: T;
  read: <K extends keyof T>(key: K, all: boolean) => Promise<T[K]>;
}) {
  const [entries, setEntries] = useState<Entries<T>>(emptyEntries);
  const revisionRef = useRef(revision);
  revisionRef.current = revision;
  const cache = useRef<{ scope: boolean | null; entries: Entries<T>; pending: Partial<Record<keyof T, Pending>> }>({
    scope: null,
    entries: emptyEntries<T>(),
    pending: {},
  });
  /** 读一份：没有进行中的（或要最新而进行中的是旧版本的）才发请求 */
  function fetchOne<K extends keyof T>(key: K, fresh: boolean, rev: number) {
    const c = cache.current,
      own = c.entries;
    const job = c.pending[key];
    if (job && !(fresh && job.revision !== rev)) return job.promise;
    const current = { revision: rev, promise: read(key, !!c.scope) };
    c.pending[key] = current;
    current.promise.then(
      (value) => {
        if (c.pending[key] === current) delete c.pending[key];
        if (c.entries === own && (own.revisions[key] ?? -1) <= rev) {
          own.values[key] = value;
          own.revisions[key] = rev;
        }
      },
      () => {
        if (c.pending[key] === current) delete c.pending[key];
      },
    );
    return current.promise;
  }
  /** 按需读：没读过的、或要求最新而已过期的才去读；读完返回全部清单 */
  async function ensure(needs: CatalogNeed<keyof T>[]) {
    const c = cache.current,
      rev = revisionRef.current;
    if (c.scope !== all) Object.assign(c, { scope: all, entries: emptyEntries(), pending: {} });
    const own = c.entries;
    const stale = needs.filter(([key, fresh]) => !given?.[key] && !hasEntry(own, key, fresh, rev));
    await Promise.all(stale.map(([key, fresh]) => fetchOne(key, fresh, rev)));
    if (c.entries === own)
      setEntries((old) =>
        sameEntries(old, own) ? old : { values: { ...own.values }, revisions: { ...own.revisions } },
      );
    return { ...defaults, ...own.values, ...given };
  }
  const data = useMemo(() => ({ ...defaults, ...entries.values, ...given }), [defaults, entries, given]);
  /** 档案已读到（fresh 时还要是本次刷新后读的）。 */
  const loaded = (key: keyof T, fresh = false) => !!given?.[key] || hasEntry(entries, key, fresh, revision);
  const ready = (needs: CatalogNeed<keyof T>[]) => needs.every(([key]) => loaded(key));
  return { ensure, data, loaded, ready };
}
