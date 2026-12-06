import { lazy, Suspense, useEffect, useEffectEvent, type ComponentProps } from 'react';
import { salesCatalogReads } from '../../sales/web/index';
import { emit, notify, readCatalog, useLoad } from '../../core/web/index';
import type { ImportPagesForApp } from './sockets/import-pages-for-app';

/** 新建订单并把这条收件标为已处理由收件箱给（一个请求办成，订单和已处理要么都成、要么都不成；别的窗口先建过会报错，错误留在窗里） */
type Props = ComponentProps<ImportPagesForApp['InboxOrderDialog']>;
type Row = Props['row'];
/** 新建出的订单：编号和单号 */
type NewOrder = Awaited<ReturnType<Props['createOrder']>>;

// 订单编辑窗点了才下载，不进首屏
const OrderEditor = lazy(() => import('../../sales/web/editor-pages').then((m) => ({ default: m.salesEditorForImport.OrderEditor })));

/** 收件箱一条转成订单编辑窗上方的对照原文；fileUrl 是原件的下载地址 */
export function inboxOrderSource(
  row: Pick<Row, 'status' | 'senderName' | 'conversation' | 'text' | 'fileName'>,
  fileUrl: string | null,
) {
  return {
    title: '收件箱原文',
    meta: [row.senderName, row.conversation].filter(Boolean).join(' · ') || '手动添加',
    hint: row.status === 'pending' ? '保存订单时一起标为已处理' : undefined,
    text: row.text || undefined,
    file: row.fileName && fileUrl ? { name: row.fileName, url: fileUrl } : undefined,
  };
}

/** 建好后的提示：订单的保存提示后面接一句收件已标为已处理 */
export const inboxOrderSaved = (savedMessage: string) => savedMessage.replace(/。$/, '') + '，收件已标为已处理。';

/**
 * 在收件箱页直接打开新建订单窗（收件箱页经插槽 InboxOrderDialog 打开）：传入原文和原文件下载链接；
 * 保存走收件箱给的 createOrder（订单和已处理一起办成），人留在收件箱页
 */
export default function InboxOrderDialog({ row, fileUrl, createOrder, close }: Props) {
  const catalog = useLoad('inbox-order-' + row.id, () => readCatalog(salesCatalogReads.catalog, ['customers', 'products']));
  const onLoadFailed = useEffectEvent((message: string) => {
    notify('没读到客户和产品档案：' + message, 'error');
    close();
  });
  useEffect(() => {
    if (catalog.error) onLoadFailed(catalog.error);
  }, [catalog.error]);
  if (catalog.error) return null;
  const saved = (_order: NewOrder, message: string) => {
    emit('erp-business-changed');
    close();
    notify(inboxOrderSaved(message));
  };
  return (
    <Suspense fallback={<p role="status">正在打开…</p>}>
      <OrderEditor
        loading={catalog.loading}
        source={inboxOrderSource(row, fileUrl)}
        customers={catalog.data?.customers ?? []}
        products={catalog.data?.products ?? []}
        close={close}
        create={createOrder}
        saved={saved}
      />
    </Suspense>
  );
}
