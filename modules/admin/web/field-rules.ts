import { isFlowKind } from '../../flow/shared/index.js';
import { flowWebForAdmin } from '../../flow/web/index';
import { productsForCustomer, salesFields, salesSharedForAdmin } from '../../sales/shared/index.js';
import { codeNames, operationsFieldReferences, purchaseBusinessStatuses, purchaseDisplay } from '../../operations/shared/index.js';
import { FINISHED_UNIT, MAX_TAX_PERCENT, RAW_UNIT, currencyNames, priceBasisNames, taxModes, type ApiJson } from '../../core/shared/index';
import { type FieldKit, moneyKit } from '../../core/web/index';
import type { RecordRefs, RefOption } from './record-refs';
import type { JsonObject, ManagedRecord } from './record-types';

const { TAX_PERCENT_STEP } = moneyKit;

// 数据管理编辑窗里每个字段怎么填：哪些不显示、下拉有哪些选项、关联字段列哪些候选、为什么锁住、
// 普通的一格按键名猜成基础的通用控件（FieldKit，财务的通用表单窗口也用它）。
/**
 * 编辑窗的上下文：在改哪一类记录、改的是哪一条（列表给的 record，带只读的 usage、订货单号这类）、关联字段的候选，
 * 以及没法提交的那几格（按字段路径“上一层.字段”，如 costs.material；原因写在那一格下面并标红）
 */
export type FieldContext = {
  module: string;
  record: ManagedRecord | null;
  refs: RecordRefs | null;
  /** 在订单、生产任务、采购明细的下拉里打字：按单号到服务端搜（useRecordRefs 的 search），别的类不用 */
  searchRef?: (kind: keyof RecordRefs, text: string) => void;
  errors?: Record<string, string>;
  /** 整份编辑窗内容（最外层）：明细里的格子要看单头的值（订单明细的产品按订单客户筛） */
  form?: JsonObject;
};
const numberFields = new Set(['length', 'width', 'height']);
/** 不给人看的键：明细自己的编号、版本、请求编号（数据还在，保存时原样带回） */
export const hiddenFields = new Set(['id', 'version', 'requestId']);
/**
 * 金额只按“元”填：产品参考单价、订单明细单价各有一个“分”和一个“元”，编辑窗只显示“元”，保存时由“元”算出“分”
 * （DataManagementEditor 的 submittedInput）。预估成本的几项库里是分，编辑窗里也按元填。
 */
export const centsTwins = new Set(['priceCents', 'unitPriceCents']);
const yuanFields = new Set(['priceExact', 'unitPriceExact']);
const timeFields = new Set(['plannedTime', 'actualTime']);
type RefKind = keyof RecordRefs | 'source' | 'batch';
/** 各模块为自己的关联字段提供候选类别。 */
const fieldReferences: Readonly<Record<string, { table: string; picker?: RefKind }>> = {
  ...salesFields.references, ...operationsFieldReferences, ...flowWebForAdmin.references,
};
/** 关联字段：显示名称或单号的可搜索选择器，不让人填编号；不是关联字段的是 undefined */
export function refKind(key: string): RefKind | undefined {
  return Object.hasOwn(fieldReferences, key) ? fieldReferences[key].picker : undefined;
}
/** 可以不关联的（选项里有“不关联”）；其余的必须选一个 */
function optionalRef(module: string, key: string) {
  if (key === 'stockId') return module === 'arrival';
  if (key === 'customerId') return module === 'products';
  return [
    'customerOrderId',
    'parentProductId',
    'stockItemId',
    'purchaseLineId',
    'finishedStockId',
    'taskId',
    'sourceId',
    'siteId',
  ].includes(key);
}
/** 库存品按用途筛：到货、领料、采购的是原材料，送货、入库的是成品 */
function stockFilter(module: string, key: string): string | null {
  if (key === 'finishedStockId' || module === 'delivery') return 'finished';
  if (module === 'arrival' || module === 'production' || module === 'purchases') return 'raw';
  return null;
}

// 订单状态直接用共用的清单，免得两处再分叉
const orderStatuses: string[] = [...salesSharedForAdmin.statuses],
  purchaseStatuses: string[] = [...purchaseBusinessStatuses],
  flowStatuses = Object.keys(flowWebForAdmin.flowStates);
/** 单据“待核对”的叫法按单据种类查（生产任务没有）；按模块名查，不是单据的查不到 */
const pendingNames: Partial<Record<string, string>> = flowWebForAdmin.pendingLabels;
/** 含税口径：值就是叫法 */
const taxModeNames: Record<string, string> = Object.fromEntries(taxModes.map((m) => [m, m]));
/**
 * 存代码的字段下拉里显示的字：和修改历史同一套（modules/operations/shared/record-choice-names.ts 的 codeNames 并上基础的
 * 计价方式、币种），另加含税口径
 */
const choiceTables: Record<string, Readonly<Record<string, string>>> = {
  ...codeNames,
  priceBasis: priceBasisNames,
  currency: currencyNames,
  taxMode: taxModeNames,
};
const choiceNames = (key: string): Readonly<Record<string, string>> | undefined =>
  Object.hasOwn(choiceTables, key) ? choiceTables[key] : undefined;

/** 状态下拉：订单原样，采购单用 purchaseStatusLabel，单据按单据种类叫（和页面上同一套词） */
function statusChoices(module: string): { values: string[]; label: (v: string) => string } {
  if (isFlowKind(module))
    return {
      // 生产任务没有待核对（安排即下达，建表也拦）
      values: flowStatuses.filter((s) => s !== 'draft' || pendingNames[module]),
      label: (v) => flowWebForAdmin.storedFlowStatusName(module, v),
    };
  if (module === 'orders') return { values: orderStatuses, label: (v) => v };
  const values =
    module === 'purchases' ? purchaseStatuses : [...orderStatuses, ...purchaseStatuses.filter((s) => !orderStatuses.includes(s))];
  return { values, label: (v) => (purchaseStatuses.includes(v) ? purchaseDisplay.purchaseStatusLabel(v) : v) };
}

/**
 * 数据管理下拉的选项：[存的值, 显示的字]。值保持原来的代码，显示一律中文。
 * 当前值不在清单里也列出来，免得一打开就被悄悄改掉；
 * 保存时由录入校验拦下、要人改选。没有下拉的字段返回 null。
 */
export function fieldChoices(key: string, current: unknown, module = ''): [string, string][] | null {
  const names = choiceNames(key);
  const { values, label } =
    key === 'status'
      ? statusChoices(module)
      : names
        ? { values: Object.keys(names), label: (v: string) => names[v] || '原来写的“' + v + '”（请改选）' }
        : { values: null, label: null };
  if (!values || !label) return null;
  const now = current == null ? '' : String(current);
  const list = now && !values.includes(now) ? [...values, now] : values;
  return list.map((v) => [v, label(v)]);
}

/**
 * 下拉里列不列“未填写”：金额结算一旦选过就不列——它是人明确确认的结算规则，清回“没选”没有业务含义，
 * 订单的录入规则也不收空值（空着交就照原值存，等于悄悄丢掉这次改动）；库里本来就空的照实显示“未填写”。
 */
const keptOnceChosen = new Set(['roundingPolicy']);
const allowsBlank = (key: string, current: unknown) => current == null || !keptOnceChosen.has(key);

/**
 * 这个字段那一类的候选（读来的那份，不改它）：订单明细按同一行选的订单列，库存品按用途筛，
 * 订单明细的产品只列这张订单客户的和没定客户的（和订单编辑窗同一个 productsForCustomer）
 */
function candidates(key: string, ctx: FieldContext, line: JsonObject | null): readonly RefOption[] {
  const kind = refKind(key),
    refs: RecordRefs = ctx.refs ?? {};
  if (kind === 'orderLines') return grouped(refs.orderLines, line?.orderId);
  if (kind === 'customerSites') return grouped(refs.customerSites, line?.customerId);
  if (kind === 'stock_items') {
    const wanted = stockFilter(ctx.module, key);
    return (refs.stock_items || []).filter((s) => !wanted || s.kind === wanted);
  }
  if (kind === 'products' && ctx.module === 'orders' && key === 'productId') return orderProducts(refs, ctx.form);
  if (!kind || kind === 'source' || kind === 'batch') return [];
  return refs[kind] || [];
}
/** 按上级分组的候选（订单明细按订单、厂区按客户）里，这个上级的那一组 */
const grouped = (groups: Record<string, RefOption[]> | undefined, parent: ApiJson | undefined) =>
  groups?.[String(parent ?? '')] || [];
/** 订单明细能选的产品：这张订单客户的和没定客户的 */
function orderProducts(refs: RecordRefs, form: JsonObject | undefined) {
  const customerId = form?.customerId;
  return productsForCustomer(refs.products || [], typeof customerId === 'number' ? customerId : null);
}
/** 一类里全部的候选（不按客户、用途筛）：当前值被筛掉了还在这里的，照它的名称显示，不说“已找不到” */
function everyCandidate(key: string, ctx: FieldContext): readonly RefOption[] {
  const kind = refKind(key),
    list = kind && kind !== 'source' && kind !== 'batch' ? ctx.refs?.[kind] : undefined;
  return Array.isArray(list) ? list : [];
}
/**
 * 收货厂区空着是什么意思：已生效的单是厂区删了、只留着当时的收货信息；还没选客户的先选客户；
 * 待送货单保存时取默认厂区，客户没有厂区就没有可取的
 */
function blankSiteLabel(ctx: FieldContext, sites: readonly RefOption[], line: JsonObject | null) {
  if (ctx.record && ctx.record.status !== 'draft') return '未关联厂区（保留单上的收货信息）';
  if (line?.customerId == null) return '先选客户';
  return sites.length ? '使用默认厂区' : '这个客户还没有厂区';
}

/**
 * 关联字段的候选：按字段找到那一类，库存品按用途筛，更正的原单、附属的产品不列自己。
 * 当前值在候选里找不到（记录已经删掉）时补一项“原来关联的记录（已找不到）”，不显示编号，也不悄悄改掉；
 * 补在这一格的选项上，不改读来的候选（同一类的别的格子不跟着多一项）。
 * line 是这一项明细（订单明细要按同一行选的订单列）。
 */
export function refOptions(key: string, current: unknown, ctx: FieldContext, line: JsonObject | null = null): RefOption[] {
  const self = ctx.record?.id == null ? null : String(ctx.record.id),
    list = candidates(key, ctx, line).filter(
      (o) => !(key === 'parentProductId' && ctx.module === 'products' && o.value === self),
    );
  const now = current == null ? '' : String(current);
  const blank = { value: '', label: key === 'siteId' ? blankSiteLabel(ctx, list, line) : '不关联' };
  const options = optionalRef(ctx.module, key) ? [blank, ...list] : [...list];
  // 候选还在读的时候不补“找不到”，免得一闪；被筛掉的（别家客户的产品）照名称列在最后，保存时由服务端说清
  if (now && ctx.refs && !options.some((o) => o.value === now))
    options.push(everyCandidate(key, ctx).find((o) => o.value === now) ?? { value: now, label: '原来关联的记录（已找不到）' });
  return options;
}

type ListWords = { item: (i: number) => string; add: string; remove: string; blank?: () => JsonObject };
/**
 * 一组明细在编辑窗里怎么叫、新加一项用什么：客户的厂区照叫法词表（“厂区 1”“新增厂区”“删除厂区”），
 * 新加的是空白厂区；别的明细“第 1 项”“增加明细”“移除本项”，照第一项的样子加
 */
export function listWords(path: string): ListWords {
  return path === 'sites'
    ? { item: (i) => '厂区 ' + (i + 1), add: '新增厂区', remove: '删除厂区', blank: salesSharedForAdmin.blankCustomerSite }
    : { item: (i) => '第' + (i + 1) + '项', add: '增加明细', remove: '移除本项' };
}

/** 用可搜索选择器的关联字段（订货单只读、送货单原件是下拉，不算） */
export const wideRef = (key: string) => refKind(key) !== 'batch' && refKind(key) !== 'source';

function stockLockedReason(key: string, value: JsonObject, record: ManagedRecord | null): string | null {
  const used = record?.usage === 'moved' ? '已有出入库记录' : record?.usage ? '已被单据或采购明细引用' : '';
  // 服务端：用过的库存品不能改种类、不能改成品关联的产品（modules/operations/server/service.ts 的 saveItem）
  if (key === 'kind' && used) return used + '，不能改种类';
  if (key === 'productId' && used && record?.productId != null) return used + '，不能改关联的产品';
  if (value.kind === 'finished' && productBoundStockFields.has(key)) return '按关联的产品';
  return null;
}

/** 为什么这一项改不了：返回原因（显示在输入框下面），能改返回 null。value 是这一格所在的那层内容 */
export function lockedReason(key: string, value: JsonObject, path: string, ctx: FieldContext): string | null {
  if (path) return null;
  if (ctx.module === 'products' && key === 'customerId' && ctx.record?.ordered && ctx.record?.customerId != null)
    return salesSharedForAdmin.PRODUCT_CUSTOMER_LOCKED;
  if (ctx.module === 'stock_items') return stockLockedReason(key, value, ctx.record);
  return null;
}
const longText = ['notes', 'requirements', 'terms', 'specification', 'productName', 'taxText'];

/** 输入框怎么填：金额按元填，数字用数字框（订单数量和税率在新建模板里留空时也是），订单税率带上下限 */
function inputKind(key: string, v: ApiJson | undefined, path: string, module: string) {
  const money = yuanFields.has(key) || (path === 'costs' && key !== 'basis');
  const taxRate = module === 'orders' && key === 'taxRate';
  const numeric =
    !money && (numberFields.has(key) || typeof v === 'number' || taxRate || (module === 'orders' && key === 'quantity'));
  return { money, numeric, taxRate };
}
/** 输入框的种类：数字、日期、时间、文字 */
const inputType = (key: string, numeric: boolean): FieldKit.Kind =>
  numeric ? 'number' : /Date$/.test(key) || key === 'date' ? 'date' : timeFields.has(key) ? 'time' : 'text';
/** 输入框没填时的提示：金额写“元”（参考单价写“没定价就空着”），存的是空写“未填写” */
const placeholderOf = (key: string, v: ApiJson | undefined, money: boolean) =>
  money ? (key === 'priceExact' ? '没定价就空着' : '元') : v === null ? '未填写' : '';

/**
 * 普通的一格（不是关联、数量单位、勾选、嵌套）按键名猜出的控件：有选项的是下拉（能空着的多一个“未填写”），
 * 长文字是占满一行的多行框，别的是输入框（见 inputKind）。标签、读屏名、锁住原因、出错由编辑窗加。
 * read 把框里的文字转回存的值：下拉、输入框清空是 null（金额是空文字），数字转成数，多行框原样。
 */
export function plainControl(
  key: string,
  v: ApiJson | undefined,
  path: string,
  module: string,
): { spec: Omit<FieldKit.Spec, 'label'>; read: (text: string) => ApiJson } {
  const span = longText.includes(key) ? 'full' : 1,
    choices = fieldChoices(key, v, module);
  if (choices)
    return {
      spec: { kind: 'select', span, options: choices, blank: allowsBlank(key, v) ? '未填写' : undefined },
      read: (text) => text || null,
    };
  if (longText.includes(key)) return { spec: { kind: 'textarea', span }, read: (text) => text };
  const { money, numeric, taxRate } = inputKind(key, v, path, module);
  return {
    spec: {
      kind: inputType(key, numeric),
      span,
      inputMode: money ? 'decimal' : undefined,
      min: taxRate ? 0 : undefined,
      max: taxRate ? MAX_TAX_PERCENT : undefined,
      step: taxRate ? TAX_PERCENT_STEP : numeric ? 'any' : undefined,
      placeholder: placeholderOf(key, v, money),
    },
    read: (text) => (text === '' ? (money ? '' : null) : numeric ? Number(text) : text),
  };
}
/** 成品库存的这几项一律取关联的产品（服务端保存时按产品填），这里只显示不让改 */
export const productBoundStockFields = new Set([
  'name',
  'length',
  'width',
  'height',
  'dimensionUnit',
  'material',
  'flute',
  'specification',
]);
/** 数量单位是定死的：原材料（纸板）只有“张”，产品、成品只有“只”，别的单位服务端拒收；只显示，跟着种类走 */
export function unitNote(module: string, path: string) {
  if (module === 'stock_items' && !path)
    return '按种类：原材料“' + RAW_UNIT + '”，成品“' + FINISHED_UNIT + '”';
  return module === 'purchases' || module === 'arrival'
    ? '纸板只有“' + RAW_UNIT + '”'
    : '产品只有“' + FINISHED_UNIT + '”';
}

/**
 * 选择器的占位文字：按这一类能搜到的写（搜索也查名称后面的小字），产品没有单号就不写单号；
 * 订单、生产任务、采购明细一开始只列最新的一页，打字按单号到服务端搜，所以只写单号
 */
export const refPlaceholders: Partial<Record<keyof RecordRefs, string>> = {
  customers: '输入客户名称、联系人或电话搜索',
  customerSites: '输入厂区名称或地址搜索',
  suppliers: '输入供应商名称、联系人或电话搜索',
  products: '输入产品名称、尺寸或料号搜索',
  stock_items: '输入库存品名称或规格搜索',
  orders: '输入订单号搜索',
  task: '输入任务单号搜索',
  purchaseLines: '输入采购单号搜索',
  orderLines: '输入产品名称搜索',
};
