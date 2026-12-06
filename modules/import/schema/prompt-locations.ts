import { promptModules } from '../../ai/shared/index.js';
import { aiForImport } from '../../ai/server/index.js';
import { defaultPromptPreset } from '../server/default-prompts/sales-order.js';
import { supplierDefaultPreset } from '../server/default-prompts/supplier-delivery.js';

const salesOrder = promptModules.find(({ id }) => id === 'sales-order');
const supplierDelivery = promptModules.find(({ id }) => id === 'supplier-delivery');
if (!salesOrder || !supplierDelivery) throw new Error('缺少识别导入的提示词模块定义。');

aiForImport.prompts.register('识别导入', { definition: salesOrder, defaultPreset: defaultPromptPreset });
aiForImport.prompts.register('识别导入', { definition: supplierDelivery, defaultPreset: supplierDefaultPreset });
