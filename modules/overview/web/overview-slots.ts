// 业务总览给别的模块页面填的组件插槽（装配从 pages.ts 按需加载后填进 modules/core/web/slots.tsx）：关联记录窗、详情里的关联段
import RecordContext from './RecordContext';
import RelatedBusiness from './RelatedBusiness';

export const OverviewSlots = { RecordContext, RelatedBusiness };
