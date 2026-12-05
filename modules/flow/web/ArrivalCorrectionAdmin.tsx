import { formatStockSize, specLine } from '../../operations/shared/index.js';
import { priceBases, priceBasisNames, quantityString, RAW_UNIT } from '../../core/shared/index';
import { FormField, FormSection, RowDelete } from '../../core/web/index';
import type { readCatalog } from './lookups-api';
import { AddRow } from './CorrectionParts';
import { usePurchaseSearch, withFound } from './lookup-refs';
import Select from './Select';
import { dateInput } from './form-inputs';
import { newCorrectionRow, type CorrectionHead, type CorrectionRow, type PriceBasis } from './arrival-correction';

/** 管理员这一栏要对照的档案：供应商、原材料库存品、采购单 */
export type AdminCatalog = Awaited<ReturnType<typeof readCatalog<'suppliers' | 'items' | 'purchases'>>>;
/**
 * 计价方式下拉：和到货明细的计价方式同一组取值、同一套叫法。
 * 不在模块顶层先算好选项：顶层的调用算副作用，会把这个窗口连同它引的文件打进首屏。
 */
const priceBasisOf = (value: string): PriceBasis | null => priceBases.find((b) => b === value) ?? null;

/**
 * 更正到货单里只有本机管理员能改的一栏：到货日期、送货单号、供应商，每行的单价和计价方式、库存品、
 * 挂哪条采购明细，加行、删行。业务账号看不到这一栏（服务端也会拦）。新加的行选了库存品或采购明细后带出纸板。
 */
export default function ArrivalCorrectionAdmin({
  head,
  setHead,
  rows,
  setRows,
  patch,
  catalog,
  busy,
}: {
  head: CorrectionHead;
  setHead: (patch: Partial<CorrectionHead>) => void;
  rows: CorrectionRow[];
  setRows: (rows: CorrectionRow[]) => void;
  patch: (i: number, value: Partial<CorrectionRow>) => void;
  /** 读不到时是空的 */
  catalog: AdminCatalog;
  busy: boolean;
}) {
  const raw = catalog.items.filter((s) => s.kind === 'raw');
  // 下拉里只有没到齐的采购单（和原单挂着的）；换挂到已到齐的要打采购单号找
  const search = usePurchaseSearch(head.supplierId);
  const purchaseLines = purchaseChoices(withFound(search.found, catalog.purchases), head.supplierId);
  const searchHint = search.searching ? '正在找…' : search.count === null ? undefined : '按单号找到 ' + search.count + ' 张';
  return (
    <FormSection
      title="管理员还能改"
      hint="改了这里的内容也是撤销原单、另出一张更正后的到货单，库存按净变化调整；采购明细只列没到齐的，打采购单号能找到已到齐的"
      columns={4}
      extra={
        <AddRow busy={busy} add={() => setRows([...rows, newCorrectionRow()])}>
          加一行
        </AddRow>
      }
    >
      <FormField label="到货日期">{dateInput(head.date, (date) => setHead({ date }), '更正后的到货日期')}</FormField>
      <FormField label="供应商送货单号">
        <input aria-label="更正后的送货单号" value={head.reference} maxLength={100} onChange={(e) => setHead({ reference: e.currentTarget.value })} />
      </FormField>
      <Select
        label="供应商"
        span={2}
        value={head.supplierId}
        options={catalog.suppliers}
        onChange={(supplierId) => setHead({ supplierId })}
      />
      {rows.map((r, i) => (
        <AdminRow key={i} r={r} i={i} raw={raw} purchaseLines={purchaseLines} patch={patch}
          search={search.setText} searchHint={searchHint}
          blocked={busy || rows.length === 1} remove={() => setRows(rows.filter((_, j) => j !== i))} />
      ))}
    </FormSection>
  );
}

function purchaseChoices(purchases: AdminCatalog['purchases'], supplierId: CorrectionHead['supplierId']) {
  return purchases
    .filter((p) => p.supplierId === supplierId)
    .flatMap((p) =>
      p.lines.map((x) => ({
        ...x,
        label: [p.number, x.name, x.specification || formatStockSize(x), '还差 ' + quantityString(Math.max(0, x.quantityUnits - x.receivedUnits)) + ' 张']
          .filter(Boolean)
          .join(' · '),
      })),
    );
}

function AdminRow({ r, i, raw, purchaseLines, patch, search, searchHint, blocked, remove }: {
  r: CorrectionRow; i: number; raw: AdminCatalog['items']; purchaseLines: ReturnType<typeof purchaseChoices>;
  search(text: string): void; searchHint?: string;
  patch(index: number, next: Partial<CorrectionRow>): void; blocked: boolean; remove(): void;
}) {
  return (
    <div className="line-card" style={{ gridColumn: '1 / -1' }}>
      <header>
        <strong>{r.item?.name || '新加的纸板（先选库存品或采购明细）'}</strong>
        <RowDelete
          label={'删掉第 ' + (i + 1) + ' 行'}
          disabled={blocked}
          onClick={remove}
        />
      </header>
      <div className="ed-grid cols-4">
        <Select
          label="库存品"
          span={2}
          value={r.stockId}
          options={raw.map((s) => ({ ...s, label: [s.name, specLine(s)].filter(Boolean).join(' · ') }))}
          empty="核对时自动对应，没有就新建"
          onChange={(stockId) => {
            const s = raw.find((x) => x.id === stockId);
            patch(i, { stockId, ...(r.index === undefined && s ? { item: { ...s, unit: RAW_UNIT } } : {}) });
          }}
        />
        <Select
          label="挂哪条采购明细"
          span={2}
          value={r.purchaseLineId}
          options={purchaseLines}
          empty="不挂采购单"
          hint={searchHint}
          onSearch={search}
          onChange={(purchaseLineId) => {
            const pl = purchaseLines.find((x) => x.id === purchaseLineId);
            patch(i, {
              purchaseLineId,
              ...(r.index === undefined && pl
                ? { item: { ...pl, unit: RAW_UNIT }, stockId: pl.stockItemId, unitPrice: pl.unitPrice, priceBasis: pl.priceBasis }
                : {}),
            });
          }}
        />
        <FormField label="计价方式">
          <select
            aria-label={'第 ' + (i + 1) + ' 行计价方式'}
            value={r.priceBasis || ''}
            onChange={(e) => patch(i, { priceBasis: priceBasisOf(e.currentTarget.value) })}
          >
            <option value="">待确认</option>
            {priceBases.map((value) => (
              <option key={value} value={value}>
                {priceBasisNames[value]}
              </option>
            ))}
          </select>
        </FormField>
        <FormField label="单价">
          <input
            aria-label={'第 ' + (i + 1) + ' 行单价'}
            inputMode="decimal"
            value={r.unitPrice ?? ''}
            onChange={(e) => patch(i, { unitPrice: e.currentTarget.value || null })}
          />
        </FormField>
      </div>
    </div>
  );
}
