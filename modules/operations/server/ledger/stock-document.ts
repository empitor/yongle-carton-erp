import { z } from 'zod';
import { many, parseStoredJson, storedData, type Store } from '../../../core/server/index.js';
import { rows } from '../../schema/rows.js';
import { stockDocumentSchema } from '../../shared/index.js';

/*
 * 库存品存进 document 列的内容（规格说明、长宽高、尺寸单位、材质、楞型、备注）：结构是共用的 stockDocumentSchema
 * （modules/operations/shared/operations-stored.ts）。写（stock-items.ts、product-stock.ts）和读都按这一份。
 */
type StockDocument = z.output<typeof stockDocumentSchema>;

/** 读一个库存品的 document 列：对不上按库里的数据报（StoredDataError，回 500、记日志） */
export const readStockDocument = (text: string, stockId: number) =>
  parseStoredJson(stockDocumentSchema, text, 'stock_items.document（库存品 ' + stockId + '）');

/** 列表、汇总里略过的库存品记在哪一种下（core 的 storedData，键是“种类:编号”） */
const LISTED_STOCK = 'stock_items.document';
const stockIdOf = (key: string) => Number(key.slice(LISTED_STOCK.length + 1));
/**
 * 列表、汇总里的一个库存品（库存品列表、流水列表同一条记录）：内容读不出来时出错记录写明是哪个（core 的 storedData.readListed）。
 * 不写内部编号，出错记录的原因摘要里有
 */
export const listedStockItem = (r: { id: number; name: string; document: string }) => ({
  kind: LISTED_STOCK,
  id: String(r.id),
  content: r.document,
  problem: storedData.listedProblem(`库存品 ${r.name} 的内容`),
});

/**
 * 列表里已经跳过（内容读不出来）、内容还是原样的库存品编号：流水列表在 SQL 里排除它们的流水；
 * 这一页又碰上新的由列表整页重查（core 的 storedData.readablePage）
 */
export function skippedStockIds(store: Store) {
  return storedData.skippedKeys(store.db, [LISTED_STOCK], (keys) =>
    many(
      store.db, rows.stock_items.pick({ id: true, document: true }),
      'SELECT id,document FROM stock_items WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify(keys.map(stockIdOf)),
    ).map((r) => ({ kind: LISTED_STOCK, id: String(r.id), content: r.document })),
  ).map(stockIdOf);
}

/**
 * 要写进 document 列的文字：写之前按同一份结构核对。对不上是服务端自己拼错了内容，
 * 按服务端错误报（出错处理回 500、写进日志），不当成“输入不对”。which 说明是哪个库存品。
 */
export function stockDocumentText(document: StockDocument, which: string) {
  const checked = stockDocumentSchema.safeParse(document);
  if (!checked.success)
    throw new Error('库存品内容不合库里的结构，没有写入（' + which + '）：' + z.prettifyError(checked.error), {
      cause: checked.error,
    });
  return JSON.stringify(checked.data);
}
