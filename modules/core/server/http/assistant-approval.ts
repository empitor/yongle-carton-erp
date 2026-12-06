// 能力凭据只存在服务端内存，不能从JSON请求或模型输出构造。
// 只有助手的执行器在人点了确认卡片、执行那份方案时现发一个（数据管理 admin/server/managed-save.ts 的 reviewedHow：助手的 records.propose_save、数据管理命令都经它），
// 经记录适配保存的参数交给业务模块；业务模块只转交、不自己发，业务服务凭它才收“助手来源”的写入。
const grants = new WeakMap<object, string>();
export function reviewedAssistantGrant(actorId: string) {
  const grant = Object.freeze({});
  grants.set(grant, actorId);
  return grant;
}
export function validAssistantGrant(grant: unknown, actorId: string | null) {
  return !!grant && typeof grant === 'object' && grants.get(grant) === actorId;
}
