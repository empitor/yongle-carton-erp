/** 删除归档的页面和助手确认卡片只在按需加载后使用业务规则。 */
export async function loadWithDeletionRules<T>(load: () => Promise<T>): Promise<T> {
  const [component] = await Promise.all([load(), import('../shared/business-management/index.js')]);
  return component;
}
