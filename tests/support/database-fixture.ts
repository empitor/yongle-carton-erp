// 测试运行器在临时环境中先加载数据库登记，各夹具和各测试都走程序的建库顺序。
import '../../server/database.js';
import '../../shared/business-management/index.js';
import { registries } from '../../modules/core/server/index.js';

/** 把数据库结构交给隔离模块图，业务登记和钩子仍由测试自己安排。 */
export function copyDatabaseSchema(target: typeof registries.schemaDefinitions) {
  const groups = registries.schemaDefinitions.groups();
  for (const { name, owner, tables, seeds } of groups) {
    if (owner !== '基础') target.register(owner, { group: name, tables, seeds });
  }
  for (const { owner, step } of registries.schemaDefinitions.registeredSteps()) {
    target.register(owner, { steps: [step] });
  }
  target.setOrder(groups.map(({ name }) => name));
}
