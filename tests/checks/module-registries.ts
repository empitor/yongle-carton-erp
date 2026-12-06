// 下层登记口子清单与静态扫描（检查名 registries）：自动发现模块出口（index.ts 与按需加载入口）导出的登记口子，
// 核对和清单一致，并算出全项目有哪些模块往每个口子登记。
// 用它的：module-registries.test.ts（守住清单和代码一致）、scripts/docs-gen/module-doc.ts（生成 docs/生成/模块表.md）。
// - 拦什么：代码出口里新出现未入清单的登记口子（unlisted）；清单里列了但出口已不存在的（missing）；
//   清单重复键（duplicateEntries）；清单手填定义文件路径与实际不符（wrongFiles）；
//   无法静态判定的导出或登记方法改写（unclear）；全项目没人调用的口子（unused）；过期 notRegistry 例外（staleNotRegistry）。
// - 为什么：下层模块靠登记口子把扩展点反转给上层，暗留口子、口子失效、动态遮蔽或错误清单路径都会悄悄破坏依赖方向或启动登记。
// - 被拦了先想什么办法：真要新增下层登记口子，补进本文件的 moduleRegistries 并写清用途与缺失后果，再跑 npm run docs:gen；
//   确认是业务动作函数（名字碰巧以 register 开头，不是架构登记口子）再登记进 notRegistry 并写明原因。
// - 例外登记在哪：本文件的 notRegistry（过期就让检查失败）。
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { isEntry, isLazyEntry, modules, ownerModule } from './module-map.js';
import { all, inModules } from './module-refs.js';
import {
  buildTargetIndex,
  defKey,
  refKey,
  regKey,
  scanCallers,
  type DiscoveredTarget,
  type ObjPath,
  type ParseCtx,
  type SourceRef,
} from './module-registries-calls.js';
import {
  collectObjectProps,
  isDefinitelyNonCallableDecl,
  isRegisterFuncName,
  isRegisterMethodName,
  lineOf,
  traceExport,
  unwrapObjectLiteral,
  valueExportsOf,
  type ResolvedExport,
  type ResolvedNs,
} from './module-registries-discover.js';

/** 一条下层登记口子：owner 是入口所在模块，file 是定义文件，symbol 是对外出口里的登记名 */
export type RegistryEntry = { owner: string; file: string; symbol: string; what: string; whenMissing: string };
/** 确认不是架构登记口子的业务函数：过期（不再出现在对应出口）检查失败 */
export type NotRegistry = { file: string; symbol: string; why: string };
/** 扫描出的一条登记口子结果：清单项（以扫描到的真实定义文件为准）加上调用方模块列表（按 module-map.ts 顺序去重） */
export type RegistryItem = RegistryEntry & { callers: string[] };
/** 代码出口里发现但没列进 moduleRegistries 的登记口子 */
export type UnlistedRegistry = { owner: string; entry: string; file: string; symbol: string; line: number };
/** 扫描时无法静态判定的导出，或会改写已发现登记方法的操作。 */
export type UnclearRegistry = { owner: string; entry: string; file: string; line: number; symbol: string; reason: string };
type Discovered = DiscoveredTarget & { entry: string; line: number };
type DiscoverBase = { owner: string; entry: string; prefix: string };
type DiscoverOut = { found: Discovered[]; unclear: UnclearRegistry[] };
type DiscoverCtx = { ctx: ParseCtx; out: DiscoverOut; seen: Set<string> };
/** 清单手填的定义文件路径与扫描到的真实定义文件不一致 */
export type WrongRegistryFile = { entry: RegistryEntry; actualFile: string };
export type RegistryScanInput = {
  files: string[]; read: (f: string) => string; registries?: readonly RegistryEntry[]; notRegistry?: readonly NotRegistry[];
};
export type RegistryScan = {
  items: RegistryItem[];
  unlisted: UnlistedRegistry[];
  missing: RegistryEntry[];
  unused: RegistryEntry[];
  staleNotRegistry: NotRegistry[];
  duplicateEntries: RegistryEntry[];
  wrongFiles: WrongRegistryFile[];
  unclear: UnclearRegistry[];
};

export const moduleRegistries: readonly RegistryEntry[] = [
  { owner: '前端-基础', file: 'modules/core/web/slots.tsx', symbol: 'registerAccountSessionReader',
    what: '读取当前登录账号与页面凭证，由启动装配接入账号模块',
    whenMissing: '主动读取会话和需要凭证的请求会报会话读取未装配；轮询保留已读到的状态' },
  { owner: '基础', file: 'modules/core/server/records/deletion-rules.ts', symbol: 'registerTableDeletion',
    what: '表的删除读写语句、规划规则、草稿判断和删后重算',
    whenMissing: '预览或执行删除时直接报 500，拒绝删除' },
  { owner: '基础', file: 'modules/core/server/records/deletion-rules.ts', symbol: 'registerRecordDeletion',
    what: '某类记录删掉前其他模块要做的配合（如删订单标导入记录）',
    whenMissing: '必检实体没登记时预览直接报 500' },
  { owner: '基础', file: 'modules/core/server/records/deletion-rules.ts', symbol: 'registerReset',
    what: '初始化清空业务数据时的表清空语句、顺序与后处理',
    whenMissing: '必参模块没登记时预览和执行直接报 500' },
  { owner: '基础', file: 'modules/core/server/records/kinds/record-kinds.ts', symbol: 'registerRecordKinds',
    what: '归档标记与永久删除墓碑允许记录的种类',
    whenMissing: '写入未登记种类直接报 500' },
  { owner: '基础', file: 'modules/core/server/backup/versioned-sqlite-spec.ts', symbol: 'registerVersionedSqlite',
    what: '配置库规格与默认文件路径（供备份核对、补丁回滚和行结构生成使用）',
    whenMissing: '未登记的配置库无法通过备份检查与回滚识别，行结构脚本缺项' },
  { owner: '基础', file: 'modules/core/server/storage/ids.ts', symbol: 'registries.autoIds.register',
    what: '表的自增编号键与核对后的取数方法',
    whenMissing: '查未登记的编号键直接报 500' },
  { owner: '基础', file: 'modules/core/server/diagnostics/operation-names.ts', symbol: 'registries.operationLabels.register',
    what: '业务动作与资源中文名',
    whenMissing: '动作和资源保留原代码供排查' },
  { owner: '基础', file: 'modules/core/server/records/audit.ts', symbol: 'registries.auditHistory.register',
    what: '各模块能查修改历史的记录类型及筛选条件',
    whenMissing: '未登记的记录类型不能查修改历史' },
  { owner: '基础', file: 'modules/core/schema/registry.ts', symbol: 'registries.schemaDefinitions.register',
    what: '各模块的完整建表分组、预置数据和按全局版本编号的升级步骤，装配统一指定建表顺序',
    whenMissing: '缺少建表分组、预置数据引用未知表或缺少升级编号时直接报 500' },
  { owner: '基础', file: 'modules/core/server/records/rehearsal-tables.ts', symbol: 'registries.rehearsalTables.register',
    what: '各表主人提供试执行用的临时触发器及记录标识投影',
    whenMissing: '收到未登记表的观察记录时直接报错，表清单覆盖由助手测试核对' },
  { owner: '基础', file: 'modules/core/server/storage/change-trail.ts', symbol: 'registries.changeTrail.register',
    what: '各表主人提供改动记号的临时触发器（增删改时记下键），业务库连接打开时装上',
    whenMissing: '这条连接答不上改过哪些键，财务补扫每次全量对照' },
  { owner: 'AI接入', file: 'modules/ai/server/recognition-modules.ts', symbol: 'aiForImport.prompts.register',
    what: '模块的默认提示词、设置地址和配置库位置（识别导入的订单、送货单识别经插座 aiForImport 登记）',
    whenMissing: '目录缺项，按该模块打开管理器时直接报 500' },
  { owner: 'AI接入', file: 'modules/ai/server/recognition-modules.ts', symbol: 'aiForAssistant.prompts.register',
    what: '模块的默认提示词、设置地址和配置库位置（助手的人设经插座 aiForAssistant 登记）',
    whenMissing: '目录缺项，按该模块打开管理器时直接报 500' },
  { owner: '共用-基础', file: 'modules/core/shared/pages.ts', symbol: 'pageRegistry.register',
    what: '全站页面编号、标题、分组、查询参数解析和跨模块记录链接',
    whenMissing: '未登记页面调用 `pageHref`/`pageParams` 直接抛错' },
  { owner: '共用-基础', file: 'modules/core/shared/field-names.ts', symbol: 'fieldRegistry.register',
    what: '业务栏目中文名与带单位标题查表',
    whenMissing: '业务字段名退回字段代码，带单位标题返回 undefined（首屏构建检查守住业务栏目登记源码进入首屏）' },
  { owner: '删除归档', file: 'modules/lifecycle/server/records.ts', symbol: 'lifecycleRegistry.registerReader',
    what: '六类档案按类型读取函数',
    whenMissing: '读取未登记档案直接报 500' },
  { owner: '共用-删除归档', file: 'modules/lifecycle/shared/deletion-business.ts', symbol: 'registerDeletionBusiness',
    what: '上层装配提供的删除范围、请求校验和展示规则',
    whenMissing: '读取或执行删除业务规则时直接报错' },
  { owner: '删除归档', file: 'modules/lifecycle/server/lifecycle.ts', symbol: 'lifecycleRegistry.registerArchiveBlocker',
    what: '六类档案归档前拦截规则',
    whenMissing: '缺少任一条必需拦截规则时，归档直接报 500' },
  { owner: '删除归档', file: 'modules/lifecycle/server/inventory-deletion.ts', symbol: 'lifecycleRegistry.registerInventoryDeletion',
    what: '删除时的库存摘要、余额与流水数量由采购库存提供',
    whenMissing: '预览或执行删除时直接报 500' },
  { owner: '删除归档', file: 'modules/lifecycle/server/impact-display.ts', symbol: 'lifecycleRegistry.registerImpactDisplay',
    what: '表主人提供删除影响清单上的流水方向和归并标记',
    whenMissing: '没有额外标记，清单按记录的普通规则展示' },
  { owner: '客户产品订单', file: 'modules/sales/server/registry.ts', symbol: 'salesRegistry.registerFlow',
    what: '改单拦截与连带、删厂区待送货检查与历史送货清理、客户修改同步、订单已发数量与进度刷新',
    whenMissing: '触发订单、改客户或读进度时直接报 500，拒绝写入' },
  { owner: '客户产品订单', file: 'modules/sales/server/registry.ts', symbol: 'salesRegistry.registerOperations',
    what: '更新产品时同保存点同步成品库存、订单订料进度',
    whenMissing: '更新产品、新建或修改订单、读订单进度时直接报 500，拒绝写入' },
  { owner: '采购库存', file: 'modules/operations/server/registry.ts', symbol: 'operationsRegistry.registerFlow',
    what: '完整视图需要的单据事实、改采购单和库存品的连带、成品批次事实与登记到货',
    whenMissing: '依赖单据事实的读写直接报 500，拒绝写入' },
  { owner: '采购库存', file: 'modules/operations/server/index.ts', symbol: 'operationsForDocuments.registerBatchExports',
    what: '单据导出登记如何写入和移除订货批次的来源导出关联',
    whenMissing: '创建带来源的批次或撤掉最后一张采购单时直接报 500，回滚变更' },
];

export const notRegistry: readonly NotRegistry[] = [];

const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const moduleOrder = modules.map((m) => m.name);

function partitionRegistries(registries: readonly RegistryEntry[]) {
  const listedByKey = new Map<string, RegistryEntry>();
  const unique: RegistryEntry[] = [];
  const duplicates: RegistryEntry[] = [];
  for (const r of registries) {
    const key = regKey(r.owner, r.symbol);
    if (listedByKey.has(key)) duplicates.push(r);
    else {
      listedByKey.set(key, r);
      unique.push(r);
    }
  }
  return { listedByKey, unique, duplicates };
}

function collectCallers(files: readonly string[], discovered: readonly Discovered[], ctx: ParseCtx, unclear: UnclearRegistry[]) {
  const index = buildTargetIndex(discovered);
  const targets = new Map(discovered.map((d) => [defKey(d.owner, d.symbol, d.file), d]));
  const callersByKey = new Map<string, Set<string>>();
  for (const { file, called, mutations } of scanCallers(files.filter(inModules), ctx, index)) {
    if (called.size) {
      const mod = ownerModule(file).name;
      for (const key of called) callersByKey.set(key, (callersByKey.get(key) ?? new Set()).add(mod));
    }
    for (const { key, line } of mutations) {
      const target = targets.get(key);
      if (!target) throw new Error(`登记口子改写指向未发现的定义：${key}`);
      const { owner, entry, symbol } = target;
      unclear.push({ owner, entry, symbol, file, line, reason: '改写了下层登记口子方法，无法静态确认调用目标' });
    }
  }
  return callersByKey;
}

const isModuleExit = (f: string) => isEntry(f) && (f.endsWith('/index.ts') || isLazyEntry(f));
const extendPaths = (chains: readonly ObjPath[], seg: string): ObjPath[] =>
  chains.map((c) => ({ sources: c.sources, localSources: c.localSources, path: [...c.path, seg] }));
const withOwnChain = (chains: readonly ObjPath[], sources: SourceRef[], localSources: SourceRef[]): ObjPath[] =>
  sources.length || localSources.length ? [...chains, { sources, localSources, path: [] }] : [...chains];
const addUnclear = (out: DiscoverOut, base: { owner: string; entry: string }, hit: { file: string; line: number; symbol: string; reason: string }) =>
  out.unclear.push({ owner: base.owner, entry: base.entry, ...hit });

function discoverObject(base: DiscoverBase, target: { obj: ts.ObjectLiteralExpression; file: string }, chains: readonly ObjPath[], dctx: DiscoverCtx) {
  const key = `discover-obj\0${target.file}\0${target.obj.pos}`;
  if (dctx.seen.has(key)) return;
  const nextCtx: DiscoverCtx = { ctx: dctx.ctx, out: dctx.out, seen: new Set([...dctx.seen, key]) };
  const collected = collectObjectProps(target.obj, target.file, dctx.ctx);
  for (const u of collected.unclear) addUnclear(dctx.out, base, { ...u, symbol: base.prefix });
  for (const [propName, info] of collected.props) {
    const symbol = `${base.prefix}.${propName}`;
    const propChains = extendPaths(chains, propName);
    if (info.unclear) { addUnclear(dctx.out, base, { ...info.unclear, symbol }); continue; }
    if (info.nestedNs) { discoverNamespace({ ...base, prefix: symbol }, info.nestedNs, withOwnChain(propChains, info.sources, info.localSources), nextCtx); continue; }
    if (info.nestedObj) { discoverObject({ ...base, prefix: symbol }, info.nestedObj, withOwnChain(propChains, info.sources, info.localSources), nextCtx); continue; }
    if (!isRegisterMethodName(propName) || info.nonCallable) continue;
    dctx.out.found.push({
      owner: base.owner, entry: base.entry, file: info.file, symbol, line: info.line,
      funcSources: info.sources, localFuncSources: info.localSources, objPaths: propChains,
    });
  }
}

function discoverResolved(
  base: { owner: string; entry: string; symbol: string; name: string; isTop: boolean },
  def: ResolvedExport,
  chains: readonly ObjPath[],
  dctx: DiscoverCtx,
) {
  const { file, node } = def;
  const line = () => lineOf(node, file, dctx.ctx);
  if (def.kind === 'unclear') {
    addUnclear(dctx.out, base, { file, line: line(), symbol: base.symbol, reason: def.reason });
    return;
  }
  const isRegName = base.isTop ? isRegisterFuncName(base.name) : isRegisterMethodName(base.name);
  if (def.kind === 'unresolved') {
    if (isRegName) addUnclear(dctx.out, base, { file, line: line(), symbol: base.symbol, reason: `重导出目标模块无法解析 '${def.spec}'` });
    return;
  }
  const ownChains = withOwnChain(chains, def.sources, def.localSources);
  if (def.kind === 'namespace') { discoverNamespace({ owner: base.owner, entry: base.entry, prefix: base.symbol }, def, ownChains, dctx); return; }
  if (isRegName && !isDefinitelyNonCallableDecl(def)) {
    dctx.out.found.push({
      owner: base.owner, entry: base.entry, file, symbol: base.symbol, line: line(),
      funcSources: def.sources, localFuncSources: def.localSources, objPaths: base.isTop ? [] : [...chains],
    });
    if (base.isTop) return;
  }
  const obj = def.init ? unwrapObjectLiteral(def.init) : null;
  if (obj) discoverObject({ owner: base.owner, entry: base.entry, prefix: base.symbol }, { obj, file }, ownChains, dctx);
}

function discoverNamespace(base: DiscoverBase, resolved: ResolvedNs, chains: readonly ObjPath[], dctx: DiscoverCtx) {
  if (!resolved.target) {
    addUnclear(dctx.out, base, { file: resolved.file, line: lineOf(resolved.node, resolved.file, dctx.ctx), symbol: base.prefix, reason: `命名空间导出指向未知模块 '${resolved.spec}'` });
    return;
  }
  const key = `discover-ns\0${resolved.target}`;
  if (dctx.seen.has(key)) return;
  const nextCtx: DiscoverCtx = { ctx: dctx.ctx, out: dctx.out, seen: new Set([...dctx.seen, key]) };
  const nsExports = valueExportsOf(resolved.target, dctx.ctx);
  for (const s of nsExports.unresolvedStars)
    addUnclear(dctx.out, base, { file: s.file, line: lineOf(s.node, s.file, dctx.ctx), symbol: base.prefix, reason: `命名空间内存在无法解析的 export * from '${s.spec}'` });
  for (const propName of nsExports.exports.keys()) {
    const def = traceExport(resolved.target, propName, dctx.ctx);
    if (def) discoverResolved({ owner: base.owner, entry: base.entry, symbol: `${base.prefix}.${propName}`, name: propName, isTop: false }, def, extendPaths(chains, propName), nextCtx);
  }
}

function discoverInEntry(entry: string, ctx: ParseCtx): DiscoverOut {
  const owner = ownerModule(entry).name;
  const out: DiscoverOut = { found: [], unclear: [] };
  const entryExports = valueExportsOf(entry, ctx);
  for (const s of entryExports.unresolvedStars)
    addUnclear(out, { owner, entry }, { file: s.file, line: lineOf(s.node, s.file, ctx), symbol: '*', reason: `无法解析 export * from '${s.spec}'` });
  for (const exportName of entryExports.exports.keys()) {
    const resolved = traceExport(entry, exportName, ctx);
    if (resolved) discoverResolved({ owner, entry, symbol: exportName, name: exportName, isTop: true }, resolved, [], { ctx, out, seen: new Set() });
  }
  return out;
}

function discoverAll(files: readonly string[], ignored: readonly NotRegistry[], ctx: ParseCtx) {
  const discovered: Discovered[] = [];
  const unclear: UnclearRegistry[] = [];
  const usedIgnored = new Set<NotRegistry>();
  for (const entry of files.filter(isModuleExit).sort(order)) {
    const res = discoverInEntry(entry, ctx);
    unclear.push(...res.unclear);
    for (const d of res.found) {
      const skip = ignored.find((item) => (item.file === d.entry || item.file === d.file) && item.symbol === d.symbol);
      if (skip) usedIgnored.add(skip);
      else discovered.push(d);
    }
  }
  return { discovered, unclear, staleNotRegistry: ignored.filter((item) => !usedIgnored.has(item)) };
}

function mergeRefs(dst: SourceRef[], src: readonly SourceRef[]) {
  const seen = new Set(dst.map((s) => refKey(s.file, s.name)));
  for (const s of src) {
    const k = refKey(s.file, s.name);
    if (!seen.has(k)) {
      seen.add(k);
      dst.push(s);
    }
  }
}

function mergeObjPaths(dst: ObjPath[], src: readonly ObjPath[]) {
  const byPath = new Map(dst.map((p) => [p.path.join('\0'), p]));
  for (const p of src) {
    const k = p.path.join('\0');
    const existing = byPath.get(k);
    if (existing) {
      mergeRefs(existing.sources, p.sources);
      mergeRefs(existing.localSources, p.localSources);
    } else {
      const copy: ObjPath = { sources: [...p.sources], localSources: [...p.localSources], path: [...p.path] };
      dst.push(copy);
      byPath.set(k, copy);
    }
  }
}

/** 按 (owner, symbol, file) 合并同一定义文件的多出口重导出，保留不同定义文件的独立登记口子 */
function mergeDiscovered(raw: readonly Discovered[]): Discovered[] {
  const byDef = new Map<string, Discovered>();
  for (const d of raw) {
    const k = defKey(d.owner, d.symbol, d.file);
    const existing = byDef.get(k);
    if (!existing) {
      byDef.set(k, {
        ...d,
        funcSources: [...d.funcSources],
        localFuncSources: [...d.localFuncSources],
        objPaths: d.objPaths.map((p) => ({ sources: [...p.sources], localSources: [...p.localSources], path: [...p.path] })),
      });
    } else {
      mergeRefs(existing.funcSources, d.funcSources);
      mergeRefs(existing.localFuncSources, d.localFuncSources);
      mergeObjPaths(existing.objPaths, d.objPaths);
    }
  }
  return [...byDef.values()].sort((a, b) => order(a.file, b.file) || a.line - b.line || order(a.symbol, b.symbol));
}

/** 扫描下层登记口子：自动发现、比对清单、统计调用方模块、核对重复键/文件路径/过期例外/动态展开 */
export function scanRegistries(input?: RegistryScanInput): RegistryScan {
  const files = input?.files ?? all;
  const read = input?.read ?? ((f: string) => readFileSync(f, 'utf8'));
  const registries = input?.registries ?? moduleRegistries;
  const ignored = input?.notRegistry ?? notRegistry;
  const ctx: ParseCtx = { known: new Set(files), read, texts: new Map(), cache: new Map() };

  const { discovered: rawDiscovered, unclear, staleNotRegistry } = discoverAll(files, ignored, ctx);
  const discovered = mergeDiscovered(rawDiscovered);
  const { unique, duplicates } = partitionRegistries(registries);
  const defsByRegKey = new Map<string, Discovered[]>();
  for (const d of discovered) {
    const k = regKey(d.owner, d.symbol);
    const list = defsByRegKey.get(k);
    if (list) list.push(d);
    else defsByRegKey.set(k, [d]);
  }

  const matchedByEntry = new Map<RegistryEntry, Discovered>();
  const matchedDefKeys = new Set<string>();
  const missing: RegistryEntry[] = [];
  const wrongFiles: WrongRegistryFile[] = [];
  for (const r of unique) {
    const defs = defsByRegKey.get(regKey(r.owner, r.symbol));
    if (!defs?.length) {
      missing.push(r);
      continue;
    }
    const exact = defs.find((d) => d.file === r.file);
    const chosen = exact ?? defs[0];
    matchedByEntry.set(r, chosen);
    matchedDefKeys.add(defKey(chosen.owner, chosen.symbol, chosen.file));
    if (!exact) wrongFiles.push({ entry: r, actualFile: chosen.file });
  }

  const unlisted = discovered
    .filter((d) => !matchedDefKeys.has(defKey(d.owner, d.symbol, d.file)))
    .map(({ owner, entry, file, symbol, line }): UnlistedRegistry => ({ owner, entry, file, symbol, line }));

  const callersByDefKey = collectCallers(files, discovered, ctx, unclear);
  unclear.sort((a, b) => order(a.file, b.file) || a.line - b.line || order(a.symbol, b.symbol) || order(a.reason, b.reason));
  const items: RegistryItem[] = unique.map((r) => {
    const found = matchedByEntry.get(r);
    const set = found ? callersByDefKey.get(defKey(found.owner, found.symbol, found.file)) : undefined;
    return { ...r, file: found?.file ?? r.file, callers: set ? moduleOrder.filter((m) => set.has(m)) : [] };
  });
  const unused = unique.filter((r) => {
    const found = matchedByEntry.get(r);
    return !!found && !callersByDefKey.get(defKey(found.owner, found.symbol, found.file))?.size;
  });
  return { items, unlisted, missing, unused, staleNotRegistry, duplicateEntries: duplicates, wrongFiles, unclear };
}

/** 扫描全项目模块代码（tests/checks/module-registries.test.ts 与 scripts/docs-gen/module-doc.ts 共用） */
export const projectRegistryScan = (): RegistryScan => scanRegistries();
