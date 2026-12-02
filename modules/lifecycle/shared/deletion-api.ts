import type { z } from 'zod';
import type { deletionSchemas, impactRowSchema } from './deletion-request.js';

type Schemas<M extends readonly string[]> = ReturnType<typeof deletionSchemas<M>>;

/*
 * 业务界面删除的接口表（服务端 modules/lifecycle/server/deletion-router.ts，挂在 /api/deletions 下；前端 modules/lifecycle/web/lifecycle-api.ts）。
 * 表的写法见 modules/core/shared/api-table.ts。正文照服务端的 zod 规则（deletion-request.ts）的输入写，服务端照样先校验。
 */

/** 删除预览：范围、范围摘要、影响清单，和库存怎么变 */
type DeletionPreview<M extends readonly string[]> = {
  selection: z.output<Schemas<M>['deletionSelection']>;
  digest: string;
  impact: z.output<typeof impactRowSchema>[];
  /** 会连带别的独立记录（真删时必须带 digest） */
  hasIndependentImpact: boolean;
  /** 被删单据有几笔出入库流水要按“库存处理方式”处理；0 表示没动过库存 */
  inventoryChoice: number;
  inventoryEffect: string;
};

/** 不在本机删已核对的单据时另带本人密码（服务端单独拿出来验，其余是删除内容） */
type ExecuteBody<M extends readonly string[]> = z.input<Schemas<M>['deletionRequestSchema']> & { password?: string };

export type DeletionApi<M extends readonly string[]> = {
  'POST /deletions/preview': { body: z.input<Schemas<M>['deletionSelection']>; response: DeletionPreview<M> };
  'POST /deletions/execute': { body: ExecuteBody<M>; response: z.output<Schemas<M>['deletionResultSchema']> };
};
