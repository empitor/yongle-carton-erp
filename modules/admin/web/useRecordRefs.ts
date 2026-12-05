import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { errorMessage, type ApiJson } from '../../core/shared/index';
import { RecordKit } from '../../core/web/index';
import { readRecords, readRefs } from './data-api';
import { refKind } from './field-rules';
import { buildRefs, refModules, type RecordRefs } from './record-refs';
import { isJsonList, isJsonObject, isManagedModule, type JsonObject, type ManagedModule, type ManagedRecord } from './record-types';

/**
 * 条数随年头涨的几类（订单、采购单、生产任务）：编辑窗打开时只读最新的一页和当前选着的，在下拉里打字再按单号搜；
 * 别的（客户、产品、供应商、库存品）条数跟着档案走，整类读一次
 */
const searched = new Set<ManagedModule>(['orders', 'purchases', 'task']);
/** 这几类下拉里打字到哪一类去搜：订单、生产任务按单号；采购明细搜它所在的采购单号 */
const searchedKinds: Partial<Record<keyof RecordRefs, ManagedModule>> = {
  orders: 'orders',
  task: 'task',
  purchaseLines: 'purchases',
};
/** 一类候选：按编号存，搜到的、补读的并进来（选过的不会因为换了关键字就没了） */
type Found = Map<number, ManagedRecord>;
const merge = (into: Found | undefined, rows: readonly ManagedRecord[]): Found =>
  new Map([...(into ?? []), ...rows.map((r) => [r.id, r] as const)]);

/** 一个值里的编号：一个编号，或一组编号（生产任务挂的订单） */
const idsIn = (v: ApiJson | undefined) => (isJsonList(v) ? v : [v]).filter((x): x is number => typeof x === 'number');
/**
 * 编辑窗里当前选着的订单、生产任务、采购单（按模块）：按字段找关联的那几格（明细里的也算）；
 * 采购明细选着的采购单在列表给的 record 上（服务端补的 purchaseIds）
 */
export function currentRefIds(input: JsonObject, record: JsonObject | null): Partial<Record<ManagedModule, number[]>> {
  const found: Partial<Record<ManagedModule, number[]>> = {};
  const add = (module: ManagedModule, ids: number[]) => (found[module] = [...new Set([...(found[module] ?? []), ...ids])]);
  const walk = (value: ApiJson | undefined) => {
    if (isJsonList(value)) value.forEach(walk);
    if (!isJsonObject(value)) return;
    for (const [key, v] of Object.entries(value)) {
      const kind = refKind(key);
      if (kind === 'orders' || kind === 'task') add(kind, idsIn(v));
      else walk(v);
    }
  };
  walk(input);
  add('purchases', idsIn(record?.purchaseIds));
  return Object.fromEntries(Object.entries(found).filter(([, ids]) => ids.length));
}

/** 一类候选打开编辑窗时读哪些：整类，或最新的一页加当前选着的 */
async function firstRead(module: ManagedModule, current: number[] | undefined): Promise<ManagedRecord[]> {
  if (!searched.has(module)) return (await readRecords(module)).records.map((x) => x.record);
  const [newest, chosen] = await Promise.all([readRefs(module, {}), current ? readRefs(module, { ids: current }) : null]);
  return [...newest.records, ...(chosen?.records ?? [])];
}

/**
 * 编辑窗的关联候选：打开时读（见 searched），关窗丢掉，下次打开重读，免得拿到旧名字；
 * search 是下拉里打字：订单、生产任务、采购明细按单号到服务端搜（连着打只搜最后一次），搜到的并进候选。
 * editing 是打开的编辑窗（编辑窗内容和在改的那条，新建时 record 是 null），没开是 null。
 */
export function useRecordRefs(
  module: string,
  editing: { input: JsonObject; record: JsonObject | null } | null,
  onError: (message: string) => void,
) {
  const [lists, setLists] = useState<Partial<Record<ManagedModule, Found>> | null>(null);
  // 每开一次编辑窗换一个：关了、换了一条以后回来的旧回答不算
  const session = useRef(0),
    timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const openKey = editing && isManagedModule(module) ? module + '|' + String(editing.record?.id ?? 'new') : null;
  // onError 每次渲染可能是新的函数：记在 ref 里取最新的（打字搜索的回答也要报）
  const latestError = useRef(onError);
  useEffect(() => {
    latestError.current = onError;
  });
  const report = useCallback((e: unknown) => latestError.current('关联的客户、产品等候选没读出来：' + errorMessage(e)), []);
  const open = useEffectEvent((current: number) => {
    if (!editing || !isManagedModule(module)) return;
    const ids = currentRefIds(editing.input, editing.record);
    const wanted = refModules[module] ?? [];
    void Promise.all(wanted.map(async (m) => [m, merge(undefined, await firstRead(m, ids[m]))] as const))
      .then((pairs) => current === session.current && setLists(Object.fromEntries(pairs)))
      .catch((e: unknown) => current === session.current && report(e));
  });
  useEffect(() => {
    const current = ++session.current;
    setLists(null);
    clearTimeout(timer.current);
    if (openKey) open(current);
  }, [openKey]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const search = useCallback((kind: keyof RecordRefs, text: string) => {
    const target = searchedKinds[kind],
      current = session.current;
    if (!target) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      readRefs(target, { q: text.trim() })
        .then((r) => current === session.current && setLists((now) => now && { ...now, [target]: merge(now[target], r.records) }))
        .catch((e: unknown) => current === session.current && report(e));
    }, RecordKit.READ_WAIT_MS);
  }, [report]);
  const refs = useMemo(
    () => lists && buildRefs(Object.fromEntries(Object.entries(lists).map(([m, found]) => [m, [...found.values()]]))),
    [lists],
  );
  return { refs, search };
}
