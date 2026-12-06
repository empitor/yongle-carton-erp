// 共用层交给单据流转的客户默认地址、尺寸单位叫法、规格写法，前后端都用，和服务端插座 salesForFlow 是两样东西。
import { defaultCustomerSite } from './domain.js';
import { dimensionUnitNames } from './product-details.js';
import { lineSpecification, specificationDifference } from './specification.js';

export const salesSharedForFlow = { defaultCustomerSite, dimensionUnitNames, lineSpecification, specificationDifference };
