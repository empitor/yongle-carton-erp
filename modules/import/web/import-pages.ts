import InboxOrderDialog from './InboxOrderDialog';
import OrderImportPage from './OrderImportPage';
import type { ImportPagesForApp } from './sockets/import-pages-for-app';

export const importPagesForApp: ImportPagesForApp = { OrderImportPage, InboxOrderDialog };
