import type { z } from 'zod';
import type { ApiJson } from '../../core/shared/index.js';
import type { recordKinds } from '../../flow/shared/index.js';
import type { flowInput } from '../../flow/shared/index.js';
import type { purchaseSchema, stockItemSchema, supplierSchema } from '../../operations/shared/index.js';
import type { customerSchema, orderSchema, productSchema } from '../../sales/shared/index.js';
import type { UnreadableWorkspace } from '../../import/shared/index.js';
import type { dataManagementTemplate } from './data-management-templates.js';
import type { ResetPreview, ResetResult, resetPreviewQuerySchema, resetRequestSchema } from './business-reset.js';
import type { managementSchemas } from './management-command.js';
import type { WorkspaceResponse, pageWorkspaceActionSchema, workspaceCommandSchema } from './workspace-command.js';

/*
 * 数据管理（本机管理员）的接口表：服务端 modules/admin/server/data-management-router.ts（挂在 /api/management 下），
 * 前端 modules/admin/web/data-api.ts。表的写法见 modules/core/shared/api-table.ts。查询参数和正文照服务端的 zod 规则的输入写，服务端照样先校验。
 */

/**
 * 一条记录：各模块的读接口组装好的那一行原样交出去（客户、产品、订单、供应商、采购单、库存品、四种单据），
 * 这里只认一定有的编号和版本；列表显示另补的几项（库存品用没用过、到货单的订货单号和原件文件名、供应商和客户名）也在里面。
 */
type ManagedRecord = { readonly id: number; readonly version: number } & { readonly [key: string]: ApiJson | undefined };
/** 编辑窗用的内容：档案、订单、采购单、库存品按各自的保存规则整理，单据按单据的录入规则整理 */
type ManagedInput =
  | z.output<typeof customerSchema>
  | z.output<typeof productSchema>
  | z.output<typeof orderSchema>
  | z.output<typeof supplierSchema>
  | z.output<typeof purchaseSchema>
  | z.output<typeof stockItemSchema>
  | ReturnType<typeof flowInput>;
type DataManagementModule = (typeof recordKinds)[number];
/**
 * 一个模块的记录：新建模板，和这一页每条列表显示的 record、编辑窗用的 input。
 * filteredRecords 是按关键字筛出来的条数，totalRecords 是这个模块一共几条；按页读的另带实际页码和一页几条（同全站列表）
 */
type ManagedList = {
  module: DataManagementModule;
  template: ReturnType<typeof dataManagementTemplate>;
  records: { record: ManagedRecord; input: ManagedInput }[];
  filteredRecords: number;
  totalRecords: number;
  page?: number;
  pageSize?: number;
};
/**
 * 数据管理命令办完：办了几条、每条的结果（各模块保存、单据流转、归档给的，原样交出去；
 * 同一请求再来时服务端只按 JSON 核对存下的那份，所以这里只认是 JSON）。删除不走这里，走删除引擎（deletion-api.ts）
 */
type ManagementResult = {
  module: DataManagementModule;
  action: z.output<typeof managementSchemas.pageCommand>['action'];
  count: number;
  results: readonly ApiJson[];
};
/** 列表上的一份识别文件：编号、版本号、文件名（归档的没记文件名时是空）。在用的另带任务、识别类型这些，数据管理不用，不列 */
type WorkspaceRow = { id: string; revision: number; fileName: string | null };
/** 初始化提交：范围和预览摘要，另加本人密码（路由取出交给验密码，其余按 resetRequestSchema 校验） */
type ResetBody = z.input<typeof resetRequestSchema> & { password: string };

export type DataManagementApi = {
  'GET /management/records': { query: z.input<typeof managementSchemas.recordsQuery>; response: ManagedList };
  /** 编辑窗的关联候选：ids 是当前选着的那几条（“1,2,3”），不给按 q 搜（同列表），从新到旧最多一页 */
  'GET /management/refs': {
    query: z.input<typeof managementSchemas.refsQuery>;
    response: { module: DataManagementModule; records: ManagedRecord[] };
  };
  'GET /management/reset-preview': { query: z.input<typeof resetPreviewQuerySchema>; response: ResetPreview };
  'POST /management/reset': { body: ResetBody; response: ResetResult };
  'POST /management/execute': { body: z.input<typeof managementSchemas.pageCommand>; response: ManagementResult };
  /** AI 识别工作区：在用的、归档的，和读不出来的（识别导入列表里的那一种） */
  'GET /management/workspaces': {
    response: { active: WorkspaceRow[]; archived: WorkspaceRow[]; unreadable: UnreadableWorkspace[] };
  };
  'POST /management/workspaces': {
    body: z.input<typeof workspaceCommandSchema> & z.input<typeof pageWorkspaceActionSchema>;
    response: WorkspaceResponse;
  };
};
