import { registries } from '../../core/server/index.js';
import { salesSchemaForFlow } from '../../sales/schema/index.js';

registries.schemaDefinitions.register('单据流转', { steps: [{
  version: 25,
  name: '客户加收货厂区，按已有联系方式回填默认厂区，给没挂厂区的待送货单挂上',
  up(db) {
    // 在同一个升级事务里交接当时的送货信息和新厂区编号，各模块只操作自己的持久表。
    db.exec(`CREATE TEMP TABLE pending_delivery_site_source AS
      SELECT id, number, created_at, document
      FROM flow_documents
      WHERE kind='delivery' AND status='draft' AND json_extract(document,'$.siteId') IS NULL;`);
    salesSchemaForFlow.addCustomerSites(db);
    db.exec(`UPDATE flow_documents SET document=json_set(document,'$.siteId',p.site_id,'$.siteName',p.site_name)
      FROM pending_delivery_site_links p WHERE flow_documents.id=p.id;
      DROP TABLE pending_delivery_site_links;
      DROP TABLE pending_delivery_site_source;`);
  },
}] });
