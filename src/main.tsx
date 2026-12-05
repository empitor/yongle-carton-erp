import '../shared/business-pages/index.js';
import React from 'react';
import { createRoot } from 'react-dom/client';
import '../modules/ai/shared/index';
import '../modules/system/shared/index';
// 财务、收件箱的页面登记不在上面的业务页面登记里，以前靠外壳顺带加载；外壳按需加载后在这里点名
import '../modules/finance/shared/index';
import '../modules/inbox/shared/index';
import App from './App';
import { SlotProvider } from '../modules/core/web/index';
// 样式都在这里引入，顺序就是优先级。页面里不要再 import 样式：懒加载的样式会排到这里列的之后，结果取决于先打开哪一页。
// 每个模块的样式放在自己的目录，只管自己的类名（tests/css-modules.test.ts）；全站共用的在 ui/。
// 先后是按冲突排出来的：两条规则特异性相同、可能落在同一个元素上、改同一个属性时，后写的说了算，这个先后和整理前一样。
// 没有这种关系的按模块从低到高排；名字带 -2、-3 的是同一主题里要压过前面别的文件的那几条（多是基础件的按钮、表格、详情卡片），
// 所以单独成一份排在后面。下面带“排在……之后”的就是这类，后面写的是它要压过的文件。
// 网页字体（思源黑体、思源宋体）：按字切成小片，浏览器只下载页面上用到的那几片；在 ui/tokens.css 的字体变量里用
import '@fontsource-variable/noto-sans-sc';
import '@fontsource-variable/noto-serif-sc';
import '../modules/core/web/tokens.css';
import '../modules/core/web/buttons.css';
import '../modules/core/web/forms.css';
import '../modules/core/web/list-layout.css';
import '../modules/core/web/elements.css';
import '../modules/overview/web/record-context.css';
import '../modules/sales/web/progress.css';
// 排在 ../modules/core/web/buttons.css、../modules/core/web/forms.css、../modules/core/web/list-layout.css 之后
import '../modules/core/web/list-toolbar.css';
// 排在 ../modules/core/web/buttons.css、../modules/core/web/forms.css、../modules/core/web/list-layout.css 之后
import '../modules/core/web/record-kit.css';
// 排在 ../modules/core/web/buttons.css、../modules/core/web/forms.css、../modules/core/web/list-layout.css、../modules/core/web/list-toolbar.css、../modules/core/web/record-kit.css 之后
import '../modules/core/web/table-text.css';
// 排在 ../modules/core/web/buttons.css、../modules/core/web/forms.css、../modules/core/web/list-layout.css、../modules/core/web/list-toolbar.css、../modules/core/web/record-kit.css 之后
import '../modules/flow/web/flow-list.css';
import '../modules/overview/web/overview.css';
// 排在 ../modules/core/web/list-layout.css 之后
import '../modules/core/web/record-table.css';
import '../modules/sales/web/records.css';
import '../modules/operations/web/records.css';
import '../modules/overview/web/related.css';
import '../modules/lifecycle/web/trash.css';
// 排在 ../modules/overview/web/overview.css、../modules/core/web/record-table.css、../modules/sales/web/records.css、../modules/operations/web/records.css、../modules/overview/web/related.css、../modules/lifecycle/web/trash.css 之后
import '../modules/overview/web/today.css';
import '../modules/core/web/record-editor.css';
import '../modules/sales/web/editors.css';
import '../modules/operations/web/operations.css';
// 排在 ../modules/core/web/elements.css、../modules/core/web/list-toolbar.css、../modules/core/web/record-kit.css、../modules/core/web/record-editor.css、../modules/sales/web/editors.css 之后
import '../modules/flow/web/flow.css';
// 排在 ../modules/flow/web/flow.css 之后
import '../modules/flow/web/production.css';
// 排在 ../modules/core/web/list-toolbar.css、../modules/core/web/record-kit.css 之后
import '../modules/core/web/warehouse-layout.css';
import '../modules/operations/web/warehouse.css';
import '../modules/flow/web/warehouse.css';
// 排在 ../modules/core/web/warehouse-layout.css、../modules/operations/web/warehouse.css、../modules/flow/web/warehouse.css 之后
import '../modules/flow/web/flow-2.css';
import '../modules/sales/web/marks.css';
import '../modules/documents/web/paper.css';
import '../modules/documents/web/templates.css';
import '../modules/finance/web/reports.css';
// 排在 ../modules/core/web/forms.css 之后
import '../modules/finance/web/finance.css';
// 排在 ../modules/finance/web/finance.css 之后
import '../modules/finance/web/books.css';
// 排在 ../modules/finance/web/finance.css 之后
import '../modules/finance/web/cash.css';
import '../modules/finance/web/finance-forms.css';
import '../modules/inbox/web/inbox.css';
// 排在 ../modules/core/web/forms.css、../modules/core/web/list-layout.css 之后
import '../modules/import/web/order-import.css';
import '../modules/import/web/ai-import-lines.css';
// 排在 ../modules/core/web/buttons.css、../modules/import/web/order-import.css 之后
import '../modules/import/web/ai-import-files.css';
// 排在 ../modules/import/web/order-import.css 之后
import '../modules/import/web/ai-import.css';
import '../modules/accounts/web/accounts.css';
import '../modules/inbox/web/channels.css';
// 排在 ../modules/core/web/buttons.css 之后
import '../modules/ai/web/ai-settings.css';
import '../modules/ai/web/prompts.css';
import '../modules/admin/web/data-management.css';
import '../modules/admin/web/admin.css';
import '../modules/admin/web/super-mode.css';
import '../modules/assistant/web/spirits.css';
import '../modules/assistant/web/spirits-pass.css';
// 排在 ../modules/assistant/web/spirits.css 之后
import '../modules/assistant/web/spirits-whisper.css';
// 排在 ../modules/assistant/web/spirits-pass.css、../modules/assistant/web/spirits-whisper.css 之后
import '../modules/assistant/web/spirits-play.css';
// 排在 ../modules/assistant/web/spirits-play.css 之后
import '../modules/assistant/web/spirits-dock.css';
import '../modules/assistant/web/messages.css';
import '../modules/assistant/web/composer.css';
import '../modules/assistant/web/review.css';
import '../modules/assistant/web/attachments.css';
import '../modules/assistant/web/memory.css';
// 排在 ../modules/core/web/forms.css、../modules/assistant/web/spirits.css、../modules/assistant/web/composer.css 之后
import '../modules/assistant/web/window.css';
// 排在 ../modules/core/web/forms.css 之后
import './palette.css';
// 排在 ../modules/core/web/buttons.css、../modules/core/web/list-layout.css 之后
import '../modules/system/web/guide.css';
import './shell.css';
// 排在 shell.css 之后
import './settings.css';
import './cross-module.css';
// 排在 ../modules/operations/web/operations.css、../modules/finance/web/reports.css、../modules/overview/web/today.css、../modules/import/web/ai-import-files.css、../modules/import/web/ai-import.css、../modules/assistant/web/window.css、../modules/system/web/guide.css 之后
import '../modules/core/web/buttons-2.css';
// 排在 ../modules/import/web/ai-import-lines.css、settings.css、../modules/core/web/buttons-2.css 之后
import '../modules/core/web/detail.css';
// 排在 ../modules/core/web/record-table.css、../modules/sales/web/records.css、../modules/operations/web/records.css、../modules/overview/web/related.css、../modules/lifecycle/web/trash.css、../modules/core/web/warehouse-layout.css、../modules/operations/web/warehouse.css、../modules/flow/web/warehouse.css、../modules/finance/web/finance.css 之后
import '../modules/core/web/list-layout-2.css';
// 排在 ../modules/flow/web/production.css、../modules/finance/web/books.css、../modules/ai/web/ai-settings.css、../modules/ai/web/prompts.css、../modules/admin/web/data-management.css、../modules/core/web/detail.css、../modules/core/web/list-layout-2.css 之后
import '../modules/core/web/elements-2.css';
// 排在 ../modules/core/web/elements-2.css 之后
import './login.css';
// 排在 ../modules/core/web/elements-2.css 之后
import './topbar.css';
// 排在 topbar.css 之后
import './account.css';
import '../modules/core/web/list-toolbar-2.css';
// 排在 ../modules/core/web/elements-2.css、../modules/core/web/list-toolbar-2.css 之后
import './mobile/mobile.css';
// 排在 ../modules/core/web/detail.css 之后
import './settings-2.css';
// 排在 ../modules/core/web/elements-2.css 之后
import '../modules/core/web/list-layout-3.css';
// 排在 ../modules/documents/web/templates.css、../modules/core/web/list-layout-3.css 之后
import '../modules/core/web/menus.css';
// 排在 ../modules/core/web/menus.css 之后
import '../modules/assistant/web/plugins.css';
// 排在 ../modules/core/web/menus.css 之后
import '../modules/core/web/detail-2.css';
// 排在 login.css、topbar.css、mobile/mobile.css、settings-2.css、../modules/core/web/menus.css 之后
import './shell-2.css';
// 排在 account.css、../modules/core/web/menus.css 之后
import '../modules/core/web/buttons-3.css';
// 排在 shell-2.css、../modules/core/web/buttons-3.css 之后
import '../modules/core/web/elements-3.css';
// 排在 ../modules/accounts/web/accounts.css、../modules/admin/web/admin.css、../modules/core/web/elements-3.css 之后
import '../modules/core/web/dialogs.css';
// 排在 palette.css、../modules/core/web/detail-2.css、../modules/core/web/dialogs.css 之后
import '../modules/core/web/forms-2.css';
// 排在 ../modules/core/web/detail-2.css、../modules/core/web/dialogs.css 之后
import '../modules/core/web/menus-2.css';
// 排在 ../modules/core/web/dialogs.css 之后
import '../modules/overview/web/related-2.css';
import '../modules/sales/web/records-2.css';
import '../modules/core/web/record-table-2.css';
// 排在 ../modules/import/web/ai-import-lines.css、../modules/core/web/dialogs.css 之后
import '../modules/import/web/ai-import-lines-2.css';
// 排在 ../modules/core/web/dialogs.css 之后
import '../modules/core/web/warehouse-layout-2.css';
import '../modules/operations/web/warehouse-2.css';
import '../modules/flow/web/warehouse-2.css';
// 排在 ../modules/core/web/dialogs.css 之后
import '../modules/core/web/list-toolbar-3.css';
// 排在 ../modules/core/web/dialogs.css 之后
import '../modules/sales/web/record-tree.css';
// 排在 ../modules/core/web/dialogs.css 之后
import '../modules/core/web/list-layout-4.css';
// 排在 ../modules/core/web/forms-2.css、../modules/core/web/warehouse-layout-2.css、../modules/flow/web/warehouse-2.css、../modules/core/web/list-layout-4.css 之后
import '../modules/core/web/detail-3.css';
// 排在 ../modules/core/web/detail-3.css 之后
import './shell-3.css';
// 排在 ../modules/core/web/menus-2.css、shell-3.css 之后
import '../modules/core/web/buttons-4.css';
// 排在 ../modules/core/web/detail-3.css 之后
import '../modules/core/web/list-layout-5.css';
import { pageRefresh, theme } from '../modules/core/web/index';
import { autoReloadPage, startApp } from './app-start';
theme.load();
// 页面一直开着，不用停
theme.followSystem();
// 服务器升级后自己刷新（只在 app-shell.ts 登记了的页面上）；要在按需加载之前装上，才接得到按需加载的文件拿不到
pageRefresh.reloadAfterUpgrade(autoReloadPage);
// 读会话、安卓 App 的接通通道和登录前就要的插槽一起装好（src/app-start.ts）；其余插槽登录后由外壳补齐（src/slots.ts）
const slots = startApp();
const container = document.getElementById('root');
if (!container) throw new Error('页面缺少放程序的 #root（index.html）');
createRoot(container).render(
  <React.StrictMode>
    <SlotProvider value={slots}>
      <App />
    </SlotProvider>
  </React.StrictMode>,
);
