import { normalizeDimensionUnit, type SpecFields } from './product-details.js';

/** 规格比较只看内容：空格、斜杠、逗号、分号、顿号、大小写、× 和 x 的写法都不算差别。 */
const specificationDimensions =
  /(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)(?:\s*[x×*]\s*(\d+(?:\.\d+)?))?\s*(mm|cm|m|毫米|厘米|米)?/i;
const specificationScale: Record<string, number> = { mm: 1, 毫米: 1, cm: 10, 厘米: 10, m: 1000, 米: 1000 };
/** × 和 * 都写成 x，转小写（去掉哪些分隔符由调用处定） */
const sameNotation = (text: string) => text.replaceAll('×', 'x').replaceAll('*', 'x').toLowerCase();
/**
 * 比较两段规格时只去掉空格、斜杠、逗号、分号、顿号；横线、下划线、破折号要留着：它们可能是编号的一部分，
 * 去掉会把不同规格算成同一个（“1-12”和“11-2”、“A-11”和“A1-1”）。
 */
const plainSpecification = (text: string) => sameNotation(text.replace(/[\s/／,，;；、]+/g, ''));
/**
 * 订单明细里真正要比对的规格：规格只是重复了产品名称（没写材质、楞型等）时不算规格，送货不拿它和库存比对。
 * 写了别的内容的照常比对，不同规格的货不混着发。这里只认“是不是照抄了品名”，横线、下划线、破折号也不算差别。
 */
export function lineSpecification(line: { specification?: string | null; productName?: string | null }) {
  const plain = (text: unknown) => sameNotation(String(text ?? '').replace(/[\s/／,，;；、\-_—]+/g, ''));
  const spec = String(line.specification ?? '').trim();
  return spec && plain(spec) !== plain(line.productName) ? spec : '';
}
/**
 * 订单上的规格是客户写的（71*41*44），成品库存品的规格是系统生成的（71×41×44 / 双瓦楞 / 加工要求）。
 * 尺寸相同就比附加内容，一边没写不算不同；一边没写单位时只比数字，不换算。
 */
export function sameSpecification(a: string, b: string) {
  const da = specificationDimensions.exec(a),
    db = specificationDimensions.exec(b);
  if (!da || !db) return plainSpecification(a) === plainSpecification(b);
  const scale = (m: RegExpExecArray) => (m[4] && da[4] && db[4] ? specificationScale[m[4].toLowerCase()] : 1);
  const numbers = (m: RegExpExecArray) =>
    [m[1], m[2], m[3]].filter(Boolean).map((n) => Math.round(Number(n) * scale(m) * 1000));
  if (numbers(da).join() !== numbers(db).join()) return false;
  const rest = (text: string, m: RegExpExecArray) => plainSpecification(text.replace(m[0], ''));
  const ra = rest(a, da),
    rb = rest(b, db);
  return !ra || !rb || ra.includes(rb) || rb.includes(ra);
}
/**
 * 两段规格哪里不一样，用同一种写法说出来给人核对（line 是订单明细写的，current 是产品现在的规格）：
 * 尺寸不一样只说尺寸（“订单明细写的是 260 × 110 × 240，产品现在是 270 × 110 × 240 mm”）；
 * 尺寸一样只说尺寸以外不一样的那段；两边没都写尺寸时整段对照。
 */
export function specificationDifference(line: string, current: string) {
  const dl = specificationDimensions.exec(line),
    dc = specificationDimensions.exec(current);
  const size = (m: RegExpExecArray) =>
    [m[1], m[2], m[3]].filter(Boolean).map(Number).join(' × ') + (m[4] ? ' ' + m[4].toLowerCase() : '');
  const rest = (text: string, m: RegExpExecArray) =>
    text.replace(m[0], '').replace(/^[\s/／,，;；、]+|[\s/／,，;；、]+$/g, '') || '—';
  if (dl && dc)
    return sameSpecification(dl[0], dc[0])
      ? '订单明细写的是“' + rest(line, dl) + '”，产品现在是“' + rest(current, dc) + '”'
      : '订单明细写的是 ' + size(dl) + '，产品现在是 ' + size(dc);
  return '订单明细写的是“' + line + '”，产品现在是“' + (current || '—') + '”';
}
/**
 * 产品的规格文字：尺寸、材质、楞型、加工要求，有什么写什么，用“ / ”隔开；一样都没有时是空串（界面显示“—”）。
 * 尺寸：长宽高一项都没填就不写这一段；填了的照实写（末尾没填的不写，中间没填的写“—”保住“长 × 宽 × 高”的位置），
 * 写了尺寸单位的带上单位，没写的只写数字，不往规格里塞占位符和“尺寸单位待确认”（要补的资料由 productNotices、产品详情提醒）。
 * 订单明细的默认规格、成品库存的规格说明都用它；sameSpecification 拿它和订单明细写的比。
 */
export const specification = (p: SpecFields & { requirements?: string | null }) => {
  const dimensions = [p.length, p.width, p.height];
  while (dimensions.length && dimensions[dimensions.length - 1] == null) dimensions.pop();
  const unit = normalizeDimensionUnit(p.dimensionUnit),
    size = dimensions.length ? dimensions.map((n) => (n == null ? '—' : String(n))).join(' × ') + (unit ? ' ' + unit : '') : '';
  return [size, p.material, p.flute, p.requirements]
    .map((v) => String(v ?? '').trim())
    .filter(Boolean)
    .join(' / ');
};
