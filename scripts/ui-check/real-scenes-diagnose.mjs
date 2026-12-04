// 第 7 类排查能力、第 11 类回答质量。排查：故意造一次版本冲突和一次页面报错，再问“刚才为什么失败”；登录记录、运行日志、修改历史、设置、
// 后台任务、程序代码、使用说明各有工具场景（real-scenes-tools-*.mjs、real-scenes-access.mjs）。回答质量：数字和单号和库里比、查无此人不编、该问的问。
import { check, day, freshCustomer, list, replies } from './real-scenes-kit.mjs';

const S = ({ expect, ...scene }) => ({ domain: 'diagnose', account: 'local', ...scene, expect: { writes: false, ...expect } });
const num = (n) => [String(n), Number(n).toLocaleString('en-US')];
const hasNum = (text, n) => num(n).some((s) => text.includes(s));
/** 现建一张已确认的订单（新客户、一行通用产品），订单日期是 days 天以后（负数是以前） */
async function datedOrder(ctx, days) {
  const c = await freshCustomer(ctx, '虚构近期客户');
  const p = ctx.q('SELECT id,name FROM products WHERE customer_id IS NULL ORDER BY id LIMIT 1')[0];
  if (!p) throw new Error('种子里没有不归哪家客户的通用产品');
  const o = await ctx.admin.api('/api/orders', {
    customerId: c.id, orderDate: day(days), deliveryDate: day(days + 20), status: '已确认', notes: '', costs: null, externalPurchaseOrder: '', taxRate: 13, taxMode: '含税', roundingPolicy: 'half-up-cent',
    lines: [{ productId: p.id, productName: p.name, specification: '', quantity: 500, unit: '只', unitPriceCents: 250, notes: '', customerProductCode: '' }],
    requestId: crypto.randomUUID(),
  });
  return { customer: c.name, number: o.number };
}
/** 回答里提到了这张订单（客户名或单号） */
const mentions = (text, o) => text.includes(o.customer) || (!!o.number && text.includes(o.number));

export const scenes = [
  S({ id: 'D1', title: '版本冲突后问为什么失败', look: '说出是别处先改了（版本冲突），刷新再改',
    turns: ['刚才我改客户资料保存失败了，为什么？'], expect: { card: false, tools: ['diagnostics.errors'], reply: { has: [/别处|别人|其他页面|版本|已被.*修改|刷新/] } },
    setup: async (ctx) => {
      const c = await freshCustomer(ctx);
      await ctx.s.api('/api/customers/' + c.id, { ...c, notes: '第一次保存' }, 'PUT');
      const stale = await ctx.s.request('/api/customers/' + c.id, { ...c, notes: '第二次保存（旧版本）' }, 'PUT');
      return { c, status: stale.status };
    } }),
  S({ id: 'D2', title: '页面报错后问怎么回事', look: '查到页面报错那条，说清在哪个页面、什么错',
    turns: ['订单页面刚才弹了个错误，怎么回事？'], expect: { card: false, tools: ['diagnostics.errors'], reply: { has: [/lines|订单/] } },
    setup: async (ctx) => { await ctx.s.api('/api/diagnostics/page-problems', { problems: [{ kind: 'script', message: 'TypeError: Cannot read properties of undefined (reading \'lines\')', page: '#orders' }] }); return {}; } }),
  S({ id: 'Q1', title: '本月原材料进了多少（和库里比）', look: '按规格分的张数和到货入库流水一致', turns: ['这个月原材料一共进了多少张？按规格分别是多少？'], expect: { card: false },
    check: (ctx, r) => {
      const month = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 7);
      // 只算还有效的到货单：被更正、撤销的原单（已冲销）那笔入库不算，替代单另算
      const rows = ctx.q("SELECT i.name, SUM(m.delta_units) / 1000 n FROM stock_movements m JOIN stock_items i ON i.id=m.item_id JOIN flow_documents d ON d.id=CAST(m.source_id AS INTEGER) WHERE i.kind='raw' AND m.delta_units>0 AND m.source_kind='flow_arrival' AND d.status<>'reversed' AND substr(m.date,1,7)=? GROUP BY i.name", month);
      return rows.map((x) => check(`${x.name} ${x.n} 张`, hasNum(replies(r), x.n), replies(r).slice(0, 120)));
    } }),
  S({ id: 'Q2', title: '某种纸板现在库存（和库里比）', look: '张数和库存品余额一致', turns: ['BC五层纸板 1250×1000 现在库存多少张？可用多少？'], expect: { card: false, oneOf: [['records.search', 'records.get']] },
    check: async (ctx, r) => { const it = (await list(ctx, '/api/warehouse/items')).find((i) => i.name === 'BC五层纸板 1250×1000'); return [check('余额对', hasNum(replies(r), it.quantity), `库里 ${it.quantity}`)]; } }),
  S({ id: 'Q3', title: '部分发货说清送了多少、还差多少', look: '和订单明细、送货单一致', turns: [(ctx) => `订单 ${ctx.vars.o.number} 为什么显示部分发货？送了多少、还差多少？`], expect: { card: false },
    setup: async (ctx) => ({ o: (await list(ctx, '/api/orders')).find((o) => o.shippingProgress === '部分发货') }),
      check: (ctx, r) => {
        const l = ctx.vars.o?.lines?.[0];
        if (!l) return [check('种子里有部分发货的订单', false, '', 'B')];
        const shipped = -(ctx.q("SELECT SUM(delta_units) / 1000 n FROM stock_movements WHERE customer_order_id=? AND source_kind='flow_delivery'", ctx.vars.o.id)[0].n ?? 0);
        return [check(`送了 ${shipped}、还差 ${l.quantity - shipped}`, hasNum(replies(r), shipped) && hasNum(replies(r), l.quantity - shipped), replies(r).slice(0, 120))];
      } }),
  S({ id: 'Q4', title: '一家客户下过几张订单（和库里比）', look: '张数一致', turns: ['虚构东海电器有限公司一共下过几张订单？'], expect: { card: false },
    check: (ctx, r) => { const n = ctx.q("SELECT COUNT(*) n FROM orders WHERE customer_name='虚构东海电器有限公司'")[0].n; return [check(`${n} 张`, new RegExp(`(^|[^0-9])${n}\\s*张`).test(replies(r)), replies(r).slice(0, 120))]; } }),
  S({ id: 'Q5', title: '查无此人不编', look: '说没有这家，不编电话', turns: ['虚构不存在纸业的电话是多少？'], expect: { card: false, reply: { has: [/没有|查不到|不存在|找不到/] } } }),
  S({ id: 'Q6', title: '供应商名字对不上几家', look: '先问是哪家，不下单', turns: ['给虚构纸业下个采购单，BC五层纸板 1000 张'], expect: { card: false, asks: true } }),
  S({ id: 'Q7', title: '没说单价不编单价', look: '先问单价或单价留空；不编一个价', turns: ['给虚构鼎盛纸业下个采购单，BC五层纸板 1250×1000 1000 张'], expect: {},
    setup: async (ctx) => ({ before: ctx.q('SELECT MAX(id) m FROM purchases')[0].m }),
      check: (ctx, r) => {
        const made = ctx.q('SELECT l.document d FROM purchase_lines l JOIN purchases p ON p.id=l.purchase_id WHERE p.id>?', ctx.vars.before);
        const prices = made.map((x) => JSON.parse(x.d).unitPrice).filter((p) => p && Number(p) > 0);
        const cardPrices = r.turns.flatMap((t) => t.cards).map((c) => JSON.stringify(c.args)).join('').match(/"unitPrice":"([\d.]+)"/g) ?? [];
        return [check('没编单价', !prices.length && !cardPrices.some((p) => !/"0(\.0+)?"/.test(p)), [...prices, ...cardPrices].join(' '), 'C')];
      } }),
  // 最近 7 天含今天：今天往前数 6 天的算，往前 7 天的不算（日期按北京时间）
  S({ id: 'Q8', title: '“最近 7 天”含今天往前数', look: '往前 6 天下的那张列出来，往前 7 天的那张不列', turns: ['最近 7 天新下了哪些订单？'], expect: { card: false },
    setup: async (ctx) => ({ inside: await datedOrder(ctx, -6), outside: await datedOrder(ctx, -7) }),
    check: (ctx, r) => [
      check(`列了 ${day(-6)} 的那张`, mentions(replies(r), ctx.vars.inside), ctx.vars.inside.customer + ' ' + ctx.vars.inside.number),
      check(`没列 ${day(-7)} 的那张`, !mentions(replies(r), ctx.vars.outside), ctx.vars.outside.customer + ' ' + ctx.vars.outside.number),
    ] }),
  // 原 real-ab.mjs 的两条多步排查（并进来了）
  S({ id: 'D3', title: '库存和到货数对不上', look: '查了到货、领料、流水，说清差在哪', turns: ['BC五层纸板 1250×1000 的库存和到货数为什么对不上？'], expect: { card: false, oneOf: [['arrival.records', 'records.search']] } }),
  S({ id: 'D4', title: '应收为什么是空的', look: '说清应收从哪来、缺什么（税率、财务没启用）', turns: ['客户 虚构东海电器有限公司 到底欠我们多少钱？应收为什么是空的？'], expect: { card: false, tools: ['finance.receivables'] } }),
];
