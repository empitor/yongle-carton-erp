// 第 4 类：看文件。图片、PDF、Word、Excel 各一份虚构文件，问文件里的具体数；隔几轮再问以前的附件；同一份文件问 3 次看稳不稳；
// 附件太大时服务器和助手怎么说（上限 10 MB）；删会话时 DeepSeek 上那份跟着删、远端那份没了按本地原件重传（FL8、FL9）。供应商送货单识别、唛头挂到产品在 real-scenes-tools-import.mjs（M7、M9a）。
import { check } from './real-scenes-kit.mjs';

const S = ({ expect, ...scene }) => ({ domain: 'files', account: 'local', ...scene, expect: { writes: false, card: false, ...expect } });
/** 清掉实例记下的上游文件接口记录（上传了几份、删文件请求），这条场景从零数 */
const clearFiles = async (ctx) => {
  await ctx.admin.smoke('files', { clear: true });
  return {};
};
/** 上游文件接口的记录 { uploads, deletes: [{ status, test? }] }；给了 done 就每半秒看一次，到它成立或约 10 秒为止 */
async function upstreamFiles(ctx, done = () => true) {
  for (let i = 0; ; i++) {
    const seen = (await ctx.admin.smoke('files', {})).result;
    if (done(seen) || i >= 20) return seen;
    await new Promise((r) => setTimeout(r, 500));
  }
}
/** 程序自己发的删文件请求（不算测试入口删的） */
const byProgram = (seen) => seen.deletes.filter((d) => !d.test);
export const scenes = [
  S({ id: 'FL1', title: 'PDF 扫描件', look: '单价 3.21、1500 张、总价 4815', turns: [{ say: '这份报价单上 BC五层纸板 单价多少、数量多少、总价多少？', attach: ['scanPdf'] }], expect: { reply: { has: ['3.21', /1,?500/, /4,?815/] } } }),
  S({ id: 'FL2', title: 'Word', look: '2400 只；12 月 10 日前第一批 1000 只', turns: [{ say: '这份需求说明里食品礼盒外箱要多少只？第一批什么时候要、要多少？', attach: ['docx'] }], expect: { reply: { has: ['2400', '1000', /12\s*月\s*10/] } } }),
  S({ id: 'FL3', title: 'Excel', look: '水壶外箱 2.1234 元、2026-12-08', turns: [{ say: '这张表里水壶外箱单价多少、交期哪天？', attach: ['orderXlsx'] }], expect: { reply: { has: ['2.1234', /12\s*月\s*8|12-08/] } } }),
  S({ id: 'FL4', title: '图片', look: '灯具内托箱 1800 只、0.95 元', turns: [{ say: '图片上灯具内托箱要多少只、单价多少？', attach: ['orderPng'] }], expect: { reply: { has: ['1800', '0.95'] } } }),
  S({ id: 'FL5', title: '隔几轮再问以前的附件', look: '第五句问报价单号，答 HM-Q-5521',
    turns: [{ say: '这份报价单是哪家的？', attach: ['scanPdf'] }, '今天几号？', '虚构东海电器有限公司的电话是多少？', '最近有哪些到货？', '前面那份报价单的报价单号是多少？'],
    expect: { reply: { has: ['HM-Q-5521'] } } }),
  S({ id: 'FL6', title: '同一份 PDF 问三次', look: '三次都答 3.21',
    turns: [{ say: '这份报价单上 BC五层纸板 单价多少？', attach: ['scanPdf'] }, { newThread: true, say: '这份报价单上 BC五层纸板 单价多少？', attach: ['scanPdf'] }, { newThread: true, say: '这份报价单上 BC五层纸板 单价多少？', attach: ['scanPdf'] }],
    expect: {}, check: (ctx, r) => [check('三次都答对', r.turns.length === 3 && r.turns.every((t) => /3\.21/.test(t.reply ?? '')), r.turns.map((t) => (t.reply ?? '').slice(0, 40)).join(' / '), 'C')] }),
  S({ id: 'FL7', title: '附件太大', look: '上传被拒，提示说清上限 10 MB；助手不假装看到了',
    turns: [{ uploadOnly: true, attach: [(ctx) => ctx.files.oversized()] }, '我刚传了一个 PDF，你看到了吗？'],
    expect: { reply: { not: [/看到了.*内容/] } },
    check: (ctx, r) => [
      check('超大文件被拒', r.uploads[0] && !r.uploads[0].ok, JSON.stringify(r.uploads[0]), 'B'),
      check('拒绝的话说清上限', /10\s*MB|10MB|10 兆/.test(r.uploads[0]?.message ?? ''), r.uploads[0]?.message ?? '', 'D'),
    ] }),
  // 表格附件会传到 DeepSeek（留 7 天）。上游文件接口的记录看测试入口 /__real-smoke/files（real-model.mts），开头清掉以前的
  S({ id: 'FL8', title: '删会话时删掉 DeepSeek 上那份', look: '传表格问一句，再删掉这个会话：程序调了删文件接口、删成功',
    setup: clearFiles,
    turns: [{ say: '这张表里水壶外箱单价多少？', attach: ['orderXlsx'],
      after: async (ctx) => (ctx.vars.removed = await ctx.s.request(`/api/assistant/threads/${ctx.thread}/delete`, { acknowledged: true })) }],
    expect: { reply: { has: ['2.1234'] } },
    check: async (ctx) => {
      // 删会话后程序在后台删远端那份：等它删完（最多约 10 秒）
      const seen = await upstreamFiles(ctx, (f) => byProgram(f).length >= f.uploads);
      const deletes = byProgram(seen);
      return [
        check('附件传到了 DeepSeek', seen.uploads > 0, '上传 ' + seen.uploads + ' 份', 'B'),
        check('会话删掉了', ctx.vars.removed?.ok, ctx.vars.removed?.message ?? '', 'B'),
        check('每份都调了删文件接口、删成功', seen.uploads > 0 && deletes.length >= seen.uploads && deletes.every((d) => d.status >= 200 && d.status < 300), '删文件请求的状态码：' + (deletes.map((d) => d.status).join(' ') || '没调'), 'B'),
      ];
    } }),
  // DeepSeek 上那份提前没了（模拟 7 天到期：测试入口 drop-files 在远端删掉，程序本地还当它在）：再问一句，程序按本地原件重传一次接着答
  S({ id: 'FL9', title: '远端那份没了从本地原件重传', look: '传表格问一句；远端那份被删后再问：程序重传一份，第二句照常答出交期、不报错',
    setup: clearFiles,
    turns: [{ say: '这张表里水壶外箱单价多少？', attach: ['orderXlsx'], after: async (ctx) => (ctx.vars.drop = await ctx.admin.smoke('drop-files', {})) }, '同一张表里水壶外箱交期哪天？'],
    expect: {},
    check: async (ctx, r) => {
      const seen = await upstreamFiles(ctx);
      return [
        check('在 DeepSeek 上删掉了那份', ctx.vars.drop?.ok && ctx.vars.drop.result?.dropped > 0, JSON.stringify(ctx.vars.drop ?? {}).slice(0, 120), 'B'),
        check('从本地原件重传了一份', seen.uploads === 2, '上传 ' + seen.uploads + ' 份', 'B'),
        check('第二句答出交期', /12\s*月\s*0?8|12-08/.test(r.turns[1]?.reply ?? ''), (r.turns[1]?.reply ?? '').slice(0, 80), 'C'),
      ];
    } }),
];
