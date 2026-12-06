import './tables.js';
import './upgrade-products.js';
import './upgrade-tax.js';

import { addCustomerSites } from './upgrade-sites.js';
import type { SalesSchemaForFlow } from './sockets/sales-schema-for-flow.js';
export { salesSchemaReferences } from './references.js';
/** 交给单据流转升级步骤的（插座 sockets/sales-schema-for-flow.ts）：v25 建厂区表、回填默认厂区，给待送货单补建厂区 */
export const salesSchemaForFlow: SalesSchemaForFlow = { addCustomerSites };
