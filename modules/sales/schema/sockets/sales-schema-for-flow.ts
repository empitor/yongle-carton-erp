/**
 * 插座 salesSchemaForFlow：客户产品订单交给单据流转升级步骤的（v25 客户加收货厂区，和待送货单挂厂区在同一个升级事务里交接）。
 * 实现（schema/index.ts）标注这个类型；验收测试在 modules/sales/tests/sockets/。
 */
import type { DatabaseSync } from 'node:sqlite';

export type SalesSchemaForFlow = {
  /**
   * 建厂区表，按客户档案回填默认厂区；单据流转先建好临时表 pending_delivery_site_source（待送货单的编号、单号、建单时间、内容），
   * 这里按它补建厂区，结果写进临时表 pending_delivery_site_links（单据编号、厂区编号、厂区名），由单据流转挂上再删掉两张临时表
   */
  addCustomerSites: (db: DatabaseSync) => void;
};
