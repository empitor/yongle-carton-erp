import type { z } from 'zod';
import type { ArchiveResult, recordArchiveInputSchema } from '../../core/shared/index.js';

/*
 * 六类档案（客户、产品、订单、供应商、采购单、库存品）批量归档、恢复的接口表
 * （服务端 modules/lifecycle/server/lifecycle-router.ts，挂在 /api 下；前端 modules/lifecycle/web/lifecycle-api.ts）。
 * 表的写法见 modules/core/shared/api-table.ts。正文照 modules/core/shared/archive-input.ts 的结构写，服务端照样先校验。
 */

/** 批量归档、恢复（modules/core/server/records/archive.ts 的 changeArchive） */
type ArchiveBody = z.input<typeof recordArchiveInputSchema>;

export type LifecycleApi<Entity extends string> = { [E in Entity as `POST /${E}/batch`]: { body: ArchiveBody; response: ArchiveResult<number> } };
