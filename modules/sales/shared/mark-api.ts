import type { z } from 'zod';
import type { ApiFile } from '../../core/shared/index.js';
import type { markRemoveSchema, markSourceKinds, markUpdateSchema } from './mark-inputs.js';

/*
 * 产品唛头资料的接口表（服务端 modules/sales/server/mark-router.ts，挂在 /api 下；前端 modules/sales/web/mark-api.ts）。
 * 表的写法见 modules/core/shared/api-table.ts。上传收原始字节（正文按文件自己的类型，文件名放查询参数 name），看原件回文件。
 */

/** 挂在产品下的一份唛头文件（product_marks 一行，带文件名） */
export type ProductMark = {
  id: number;
  productId: number;
  fileSha256: string;
  page: number;
  title: string;
  sourceKind: (typeof markSourceKinds)[number];
  sourceRef: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  version: number;
  fileName: string;
};

export type MarksApi = {
  'GET /products/:id/marks': { response: ProductMark[] };
  /** 同一产品已有同一文件同一页的，回那一份 */
  'POST /products/:id/marks/upload': { query: { name: string; title?: string }; body: ApiFile; response: ProductMark };
  /** 原件：PNG、JPEG、WEBP、PDF 直接显示，别的下载 */
  'GET /marks/:id/file': { response: ApiFile };
  'PUT /marks/:id': { body: z.input<typeof markUpdateSchema>; response: ProductMark };
  'DELETE /marks/:id': { body: z.input<typeof markRemoveSchema>; response: { id: number; removed: true } };
};
