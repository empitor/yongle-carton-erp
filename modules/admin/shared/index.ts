// 对外接口：别的模块只能从这里引用这个模块
export { businessResetSchema, businessResetScope, resetPreviewQuerySchema, resetRequestSchema } from './business-reset.js';
export type { BusinessResetScope, ResetPreview, ResetResult } from './business-reset.js';
export type { DataManagementApi } from './data-management-api.js';
export { managementSchemas } from './management-command.js';
export { WORKSPACE_REVISION_MISSING, pageWorkspaceActionSchema, workspaceCommandSchema, workspaceResponseSchema } from './workspace-command.js';
export type { WorkspaceResponse } from './workspace-command.js';
export { dataManagementTemplate } from './data-management-templates.js';
/** 助手打开页面的模块别名（记录模块 → 页面地址），助手的共用层导航用 */
export { modulePages } from './record-modules.js';
