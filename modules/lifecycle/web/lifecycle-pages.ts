// 装配按需加载的归档页和删除窗，合成插座值经 pages.ts 对外（两个都用删除归档的业务规则）
import DatabaseDeleteDialog from './DatabaseDeleteDialog';
import type { LifecyclePagesForApp } from './sockets/lifecycle-pages-for-app';
import TrashPage from './TrashPage';

export const lifecyclePagesForApp: LifecyclePagesForApp = { TrashPage, DatabaseDeleteDialog };
