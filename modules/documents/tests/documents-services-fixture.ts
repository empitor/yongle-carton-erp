// 单据导出的两样服务给别的模块的测试直接调（生成导出文件和交付、读写单据模板设置）：
// 产品代码里只有单据导出自己用（路由、交给助手的工具），不进出口。先加载出口，登记的删除规则等和经出口时一样。
import '../server/index.js';
export { BusinessDocuments } from '../server/service.js';
export { DocumentTemplateSettings } from '../server/settings.js';
// 单据上一格的键（别的模块的测试按它找印出来的字段）
export { docFieldKey } from '../server/apply-template.js';
