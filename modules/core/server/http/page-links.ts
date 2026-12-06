// 服务端拼站内地址：带查询参数的统一写法只有助手打开页面用（前端不用，不放共用层出口）。
// 定义和两端都用的页面地址引擎（pageHref、pageParams……）放在一起，在 modules/core/shared/pages.ts。
export { withPageQuery } from '../../shared/pages.js';
