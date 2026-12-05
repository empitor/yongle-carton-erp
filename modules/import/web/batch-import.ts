import { errorMessage } from '../../core/shared/index';

/** 导入预览里这里要用的：生成预览时的识别版本 */
type Preview = { plan: { source: { revision: number } } };
/** 一份要导入的文件：编号、打开窗口时生成的预览、勾了“是另一个产品”的行 */
export type BatchItem<P extends Preview> = { id: string; preview: P; distinct: string[] };
/** 一份办完的结果：导入成了（按的是哪份预览、订单号），或没导入的原因 */
export type BatchOutcome<P extends Preview> =
  | { id: string; preview: P; receipt: { orderNumber: string } }
  | { id: string; error: string };

/** 打开窗口时一份文件准备好的样子：导入过的（订单号），或按最新版本生成的预览 */
export type BatchPrepared<P> = { receipt: { orderNumber: string } } | { preview: P };

/**
 * 打开批量导入窗时给一份文件生成预览。先等页面上这份文件正在办的事办完（settled）：右栏自动保存客户和产品选择会让
 * 识别版本加一，夹在读版本和发预览之间，预览就按旧版本被拒（409）。再读最新版本；导入过的直接记成导入好的。
 */
export async function prepareBatchFile<P>(
  id: string,
  send: {
    settled: (id: string) => Promise<void>;
    read: (id: string) => Promise<{ revision: number; imported?: { orderNumber: string; historical?: boolean } }>;
    preview: (id: string, revision: number) => Promise<P>;
  },
): Promise<BatchPrepared<P>> {
  await send.settled(id);
  const w = await send.read(id);
  if (w.imported && !w.imported.historical) return { receipt: { orderNumber: w.imported.orderNumber } };
  return { preview: await send.preview(id, w.revision) };
}

/**
 * 批量导入窗一份份导入。这次前面导入成了的几份算同一批：后面的先带着它们重新预览
 * （按打开窗口时那份预览的识别版本，用上它们刚建的客户、同一个产品），再按新预览导入；
 * 还没有导入成的（第一份，或前面都没成）直接按打开窗口时的预览导入。没导入成的不算进同一批。
 * 每份办完交给 onOutcome；交回导入成了的几份的编号。
 */
export async function importBatch<P extends Preview>(
  items: BatchItem<P>[],
  send: {
    preview: (id: string, revision: number, batch: string[]) => Promise<P>;
    execute: (id: string, preview: P, distinct: string[], batch: string[]) => Promise<{ orderNumber: string }>;
  },
  onOutcome: (outcome: BatchOutcome<P>) => void,
) {
  const batch: string[] = [];
  for (const item of items) {
    try {
      const preview = batch.length
        ? await send.preview(item.id, item.preview.plan.source.revision, [...batch])
        : item.preview;
      const receipt = await send.execute(item.id, preview, item.distinct, [...batch]);
      batch.push(item.id);
      onOutcome({ id: item.id, preview, receipt });
    } catch (e) {
      onOutcome({ id: item.id, error: errorMessage(e) });
    }
  }
  return batch;
}
