// 界限快照的取数（assistant-tool-limits.test.ts 拿它和 assistant-tool-limits.json 比）：按工具目录的顺序每条一行，
// 记下工具归哪组、什么类别、要什么权限、四种账号能不能用、是不是常用、写入怎么走（方案、卡片、直接执行）、不可逆和只限本机、
// 要不要输密码，说明和参数结构的指纹；另记四种账号拿到的命令目录和原生工具的指纹。
// 工具搬去各业务模块的过程中这些都不许变：名单留在助手、按名字列，搬家只换写的地方。
import { createHash } from 'node:crypto';
import { Store, localAdministratorActor } from '../../core/server/index.js';
import { AssistantToolRegistry } from '../server/tool-registry.js';
import { toolDefinitions } from '../server/tool-catalog.js';
import { WORKFLOW_WRITES } from '../server/chat/workflow-cards.js';
import { WORKFLOW_DIRECT } from '../server/chat/workflow-direct.js';
import { commonCommands } from '../server/command-directory.js';
import { directoryMessage, requestTools } from '../server/chat/command-tools.js';
import { destructivePlan, localOnlyPlan, passwordRequired } from '../server/plan-rules.js';
import { actor, grant, pageActor } from '../../../tests/support/actor-fixture.js';

const fingerprint = (value: unknown) =>
  createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex').slice(0, 12);

/** 四种账号：能改业务的、出纳、从域名进来的超级管理员、本机最高管理员 */
const superFields = {
  name: '虚构超级管理员',
  permissions: grant('business:edit', 'import:execute', 'finance:view', 'finance:edit', 'finance:approve', 'finance:cash', 'finance:close'),
  role: 'super_admin' as const,
};
const accounts = {
  编辑: actor,
  出纳: pageActor({ id: 'fictional-cashier', name: '虚构出纳', permissions: grant('finance:view', 'finance:cash'), role: 'admin' as const }),
  超管: pageActor({ id: 'fictional-remote-super', ...superFields }),
  本机: localAdministratorActor(pageActor({ id: 'fictional-owner', ...superFields })),
};
type Who = keyof typeof accounts;
const who = Object.keys(accounts).filter((k): k is Who => Object.hasOwn(accounts, k));

/** 按方案判断的几样：参数空着和带“删除”动作各探一次，写成“总是”“删除时”或空 */
function probe(judge: (plan: { tool: string; args: Record<string, unknown> }) => boolean, tool: string) {
  const plain = judge({ tool, args: {} }),
    deleting = judge({ tool, args: { action: 'delete' } });
  return plain ? '总是' : deleting ? '删除时' : '';
}
/** 判断密码时单据流转只看“这些单据里哪些还没核对”：探测时一张都没有 */
const noDrafts = { draftIds: () => [] };

/** 流程类、业务类的写入怎么走：业务类出方案卡片；流程类按两张名单（出卡片的、直接执行的） */
function writeWay(name: string, kind: string, plans: boolean) {
  if (kind === 'read') return '';
  if (kind === 'business') return plans ? '方案' : '业务类没有方案';
  const ways: string[] = [];
  const write = Object.hasOwn(WORKFLOW_WRITES, name) ? WORKFLOW_WRITES[name] : undefined;
  if (write) ways.push(('planned' in write ? '按方案出卡片' : '卡片') + (write.when ? '（按参数）' : ''));
  const direct = Object.hasOwn(WORKFLOW_DIRECT, name) ? WORKFLOW_DIRECT[name] : undefined;
  if (direct) ways.push('直接' + (typeof direct.does === 'function' ? '：按结果写' : direct.does ? '：' + direct.does : ''));
  return ways.join('／');
}

/** 现在的界限：每条工具一行（按目录顺序），四种账号的命令目录指纹 */
export function toolLimits() {
  const registry = new AssistantToolRegistry(new Store(':memory:'));
  try {
    const shown = new Map(registry.view().tools.map((t) => [t.name, t]));
    const usable = Object.fromEntries(who.map((w) => [w, new Map(registry.view(accounts[w]).tools.map((t) => [t.name, t.permitted]))]));
    const common: ReadonlySet<string> = new Set(commonCommands);
    const tools = toolDefinitions.map((t) => {
      const view = shown.get(t.name);
      if (!view) throw new Error('注册表里没有目录里的工具：' + t.name);
      return {
        名字: t.name,
        组: view.pluginId,
        风险: t.risk,
        类别: view.kind,
        权限: view.permissions.join('、'),
        ...(view.permissionNote ? { 权限说明: view.permissionNote } : {}),
        能用: who.filter((w) => usable[w].get(t.name)).join('、'),
        常用: common.has(t.name),
        写入: writeWay(t.name, view.kind, !!t.commit),
        不可逆: probe(destructivePlan, t.name),
        只限本机: probe(localOnlyPlan, t.name),
        要密码: who
          .map((w) => [w, probe((p) => passwordRequired(noDrafts, p, accounts[w]), t.name)])
          .filter(([, when]) => when)
          .map(([w, when]) => w + when)
          .join('、'),
        自带版本: !!t.stamp,
        说明: fingerprint(t.description),
        参数: fingerprint(view.parameters),
      };
    });
    const directories = Object.fromEntries(
      who.map((w) => {
        const commands = registry.exposed(accounts[w]);
        return [w, fingerprint({ directory: directoryMessage(commands), tools: requestTools(commands).tools })];
      }),
    );
    return { 工具: tools, 命令目录: directories };
  } finally {
    registry.close();
  }
}
