import type { ImportMapping, OrderDraft } from '../shared/index';

/** 识别结果页的客户、产品对照起点：客户和每一行产品都还没选（页面拿服务端存的对照往上盖） */
export function emptyImportMapping(draft: OrderDraft): ImportMapping {
  return {
    customer: { mode: 'pending' },
    products: Object.fromEntries(draft.lines.map((l) => [l.id, { mode: 'pending' }])),
    roundingPolicy: 'exact-cents',
  };
}
