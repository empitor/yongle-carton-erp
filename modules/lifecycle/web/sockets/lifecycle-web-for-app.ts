/**
 * 插座 lifecycleWebForApp：装配填进基础插槽 recordLifecycle 的档案批量归档恢复（登录后的外壳就装上，和页面里的件分开放）。
 * 实现在 services.ts 标注这个类型；验收测试在 modules/lifecycle/tests/sockets/lifecycle-for-app.test.ts。
 */
import type { BusinessSlotTypes } from '../../../core/web/index';
import type { LifecycleOutcome } from './lifecycle-parts';

export type LifecycleWebForApp = {
  /** 档案（客户、产品、订单、供应商、采购单、库存品）批量归档、恢复：逐条办，办完怎么说和单据同一套 */
  recordLifecycle(props: BusinessSlotTypes['RecordLifecycleProps']): Promise<LifecycleOutcome>;
};
