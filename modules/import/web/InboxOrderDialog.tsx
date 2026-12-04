import { lazy, Suspense, useEffect, useEffectEvent } from 'react';
import { errorMessage } from '../../core/shared/index';
import type { Order } from '../../sales/shared/index.js';
import { salesApi } from '../../sales/web/index';
import { emit, notify, useLoad } from '../../core/web/index';

type Row = {
  id: number;
  version: number;
  status: string;
  senderName: string;
  conversation: string;
  text: string;
  fileName: string | null;
};
type Props = {
  row: Row;
  fileUrl: string | null;
  markConverted(item: Pick<Row, 'id' | 'version'>): Promise<unknown>;
  close(): void;
};

// 订单编辑窗点了才下载，不进首屏
const OrderEditor = lazy(() => import('../../sales/web/editor-pages').then((m) => ({ default: m.OrderEditor })));

/** 收件箱一条转成订单编辑窗上方的对照原文；fileUrl 是原件的下载地址 */
export function inboxOrderSource(
  row: Pick<Row, 'status' | 'senderName' | 'conversation' | 'text' | 'fileName'>,
  fileUrl: string | null,
) {
  return {
    title: '收件箱原文',
    meta: [row.senderName, row.conversation].filter(Boolean).join(' · ') || '手动添加',
    hint: row.status === 'pending' ? '保存订单后标为已处理' : undefined,
    text: row.text || undefined,
    file: row.fileName && fileUrl ? { name: row.fileName, url: fileUrl } : undefined,
  };
}

/** 订单存好后用收件箱页给的 mark 标“已转订单”；标记失败明确提示，不吞错 */
export async function finishInboxOrder(
  row: Pick<Row, 'id' | 'version' | 'status'>,
  record: Pick<Order, 'number'>,
  savedMessage: string,
  mark: Props['markConverted'],
): Promise<{ message: string; tone: 'done' | 'error' }> {
  if (row.status !== 'pending') return { message: savedMessage, tone: 'done' };
  try {
    await mark(row);
    return { message: savedMessage.replace(/。$/, '') + '，收件已标为已处理。', tone: 'done' };
  } catch (err: unknown) {
    const head = record.number ? '订单 ' + record.number + ' 已建立' : '订单已建立';
    return { message: head + '，但收件没能标为已处理：' + errorMessage(err), tone: 'error' };
  }
}

/** 在收件箱页直接打开新建订单窗（收件箱页经插槽 InboxOrderDialog 打开）：传入原文和原文件下载链接，保存后标记收件为已处理，人留在收件箱页 */
export default function InboxOrderDialog({ row, fileUrl, markConverted, close }: Props) {
  const catalog = useLoad('inbox-order-' + row.id, () => salesApi.readCatalog(['customers', 'products']));
  const onLoadFailed = useEffectEvent((message: string) => {
    notify('没读到客户和产品档案：' + message, 'error');
    close();
  });
  useEffect(() => {
    if (catalog.error) onLoadFailed(catalog.error);
  }, [catalog.error]);
  if (catalog.error) return null;
  const saved = async (record: Order, message: string) => {
    const outcome = await finishInboxOrder(row, record, message, markConverted);
    emit('erp-business-changed');
    close();
    notify(outcome.message, outcome.tone);
  };
  return (
    <Suspense fallback={<p role="status">正在打开…</p>}>
      <OrderEditor
        loading={catalog.loading}
        source={inboxOrderSource(row, fileUrl)}
        customers={catalog.data?.customers ?? []}
        products={catalog.data?.products ?? []}
        close={close}
        saved={saved}
      />
    </Suspense>
  );
}
