// 只有前端用的页面登记读法：页面标题和短名、按分组列页面、带页签的站内地址。
// 定义在共用层 ../shared/pages.ts（和两端都用的页面地址同一套），经出口的 pageKit 一个名字给各模块前端和装配。
export { pageShortTitle, pageTitle, pagesInGroup, withPageTab } from '../shared/pages';
