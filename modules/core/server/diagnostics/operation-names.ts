import { AppError } from '../http/errors.js';
import type { ModuleName } from '../records/kinds/module-names.js';

type ActionLabel = readonly [method: string, path: RegExp, label: string];
type ResourceLabel = readonly [prefix: string, label: string];
type Labels = { actions?: readonly ActionLabel[]; resources?: readonly ResourceLabel[] };

const actions: ActionLabel[] = [];
const batchPath = /^\/[^/]+\/batch$/;
const actionOwners = new Map<string, ModuleName>([[`POST ${batchPath}`, '基础']]);
const resourceOwners = new Map<string, ModuleName>();
const resources: ResourceLabel[] = [];
const knownRoots = new Set<string>();
const verbs: Record<string, string> = { GET: '查看', POST: '保存', PUT: '修改', PATCH: '修改', DELETE: '删除' };

function checkLabels(owner: ModuleName, kind: string, keys: readonly string[], owners: ReadonlyMap<string, ModuleName>) {
  const seen = new Set<string>();
  for (const key of keys) {
    const first = owners.get(key);
    if (first || seen.has(key)) throw new AppError(`${kind}“${key}”已由${first ?? owner}登记。`, 500);
    seen.add(key);
  }
}

export const operationLabels = {
  /** 地址从 /api 之后开始。具体动作按登记顺序匹配，方法写 * 时匹配所有方法。 */
  register(owner: ModuleName, { actions: newActions = [], resources: newResources = [] }: Labels): void {
    const actionKeys = newActions.map(([method, pattern]) => `${method.toUpperCase()} ${pattern}`);
    const resourceKeys = newResources.map(([prefix]) => prefix);
    checkLabels(owner, '操作叫法', actionKeys, actionOwners);
    checkLabels(owner, '资源叫法', resourceKeys, resourceOwners);
    actionKeys.forEach((key) => actionOwners.set(key, owner));
    resourceKeys.forEach((key) => resourceOwners.set(key, owner));
    for (const [method, pattern, label] of newActions) actions.push([method.toUpperCase(), new RegExp(pattern), label]);
    for (const [prefix, label] of newResources) {
      resources.push([prefix, label]);
      knownRoots.add(prefix.split('/')[1]);
    }
    resources.sort(([a], [b]) => b.length - a.length);
  },
};

operationLabels.register('基础', {
  actions: [['POST', /^\/diagnostics\/page-problems$/, '上报页面报错']],
  resources: [['/diagnostics', '诊断记录']],
});

/** 先对具体动作，再对通用批量动作，最后用资源和方法拼出叫法。 */
export function operationName(method: string, path: string): string {
  const m = method.toUpperCase(),
    p = path.replace(/^\/api(?=\/|$)/i, '').replace(/\/+$/, '') || '/';
  for (const [want, pattern, name] of actions) if ((want === '*' || want === m) && p.search(pattern) >= 0) return name;
  if (m === 'POST' && batchPath.test(p)) return '批量归档或恢复';
  const resource = resources.find(([prefix]) => p === prefix || p.startsWith(prefix + '/'));
  return resource ? (verbs[m] ?? '操作') + resource[1] : '其他操作';
}

/** 记录里的地址留几段、每段几个字、整串几个字 */
const ROUTE_LIMITS = { segments: 2, segmentChars: 30, pathChars: 80 };

/**
 * 记录里存的地址：不存原样（地址可以被人写成任意文字），只按路由留 /api 加前两段，
 * 每段只留小写字母、数字、-、_（档案名 stock_items 这类），整串 80 字以内；第一段不是已知接口的只记 /api。
 */
export function routePath(path: string): string {
  const parts = path
    .toLowerCase()
    .split('?')[0]
    .replace(/^\/api(?=\/|$)/, '')
    .split('/')
    .filter(Boolean)
    .slice(0, ROUTE_LIMITS.segments)
    .map((p) => p.replace(/[^a-z0-9_-]/g, '').slice(0, ROUTE_LIMITS.segmentChars))
    .filter(Boolean);
  return parts.length && knownRoots.has(parts[0]) ? ('/api/' + parts.join('/')).slice(0, ROUTE_LIMITS.pathChars) : '/api';
}
