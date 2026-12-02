// 使用说明（“使用说明”页 GET /api/guide 和助手的 guide.read）：按账号只给各自能看的章（modules/system/server/manual-readers.ts 一张表，
// 两边都在服务端筛），没权限的章当不存在；超长的章先给小节目录，每一小节都取得到全文。
// 读的是真的使用手册 docs/使用手册.md，手册改了这里跟着验；账号和库都是虚构的、在内存里。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { z } from 'zod';
import { Store, type Actor } from '../../modules/core/server/index.js';
import { readUserManual, userManualRouter } from '../../modules/system/server/user-manual.js';
import { chapterReaders } from '../../modules/system/server/manual-readers.js';
import { field } from '../../modules/assistant/server/chat/result-fields.js';
import { financePermissions } from '../../modules/core/shared/accounts.js';
import { ctxOf } from '../support/assistant-fixture.js';
import { pageActor } from '../support/actor-fixture.js';
import { listen, startHttp, stateActor } from '../support/http-fixture.js';
import { readAs } from '../support/read-result.js';

const manual = readUserManual();
const titles = manual.sections.map((s) => s.title);
/** 大家都有的四章、只给管理员的六章（照 2026-11-28 定的表，和 manual-readers.ts 分开写，对照用） */
const everyone = ['登录和账号', '认识页面', 'AI 助手', '常见问题'];
const adminOnly = titles.filter((t) => t.startsWith('管理员：') || t === '备份');
const businessView = titles.filter((t) => t !== '财务' && !adminOnly.includes(t)),
  cashierView = titles.filter((t) => everyone.includes(t) || t === '财务');
/** 除管理员外四种级别各看得到的章（建号时选的级别，modules/accounts/server/account-db.ts 的 levelGrant） */
const levels = [
  { level: 'staff', name: '虚构业务员', sees: businessView },
  { level: 'viewer', name: '虚构只读', sees: businessView },
  { level: 'finance', name: '虚构财务', sees: titles.filter((t) => !adminOnly.includes(t)) },
  { level: 'cashier', name: '虚构出纳', sees: cashierView },
];
// 管理员账号：超级管理员角色，账号库读出来时带全部财务权限（modules/accounts/server/account-db.ts 的 accountPermissions）
const admin = pageActor({ id: 'guide-admin', name: '虚构管理员', permissions: ['business:edit', ...financePermissions], role: 'super_admin' });
const staff = pageActor({ id: 'guide-staff', name: '虚构业务员', permissions: ['business:edit', 'import:execute'], role: 'admin' });
const cashier = pageActor({ id: 'guide-cashier', name: '虚构出纳', permissions: ['finance:view', 'finance:cash'], role: 'admin' });
const guideView = z.object({ title: z.string(), intro: z.string(), sections: z.array(z.object({ title: z.string(), body: z.string() })) });

/** 一章按“### 小标题”切开：开头（第一个小标题之前）和各小节（不带小标题那行），对照 guide.read 用 */
function partsOf(body: string) {
  const pieces = body.split(/\n(?=### )/);
  const lead = pieces[0].startsWith('### ') ? '' : pieces[0].trim();
  const subs = pieces
    .filter((p) => p.startsWith('### '))
    .map((p) => ({ heading: p.split('\n')[0].slice(4).trim(), body: p.split('\n').slice(1).join('\n').trim() }));
  return { lead, subs };
}

/** 结果里点到的章：章节、对得上的小节和“还有”里“章 › 小节”的章 */
function chaptersNamed(result: unknown): string[] {
  const r = readAs(result, {});
  const blocks = z.array(z.object({ 小节: z.string() })).optional().parse(r.对得上的小节) ?? [];
  const rest = z.array(z.string()).optional().parse(r.还有) ?? [];
  const named = [...blocks.map((b) => b.小节), ...rest].map((n) => n.split(' › ')[0]);
  return typeof r.章节 === 'string' ? [r.章节, ...named] : named;
}

test('手册每个二级标题都在“谁看哪章”的表里（modules/system/server/manual-readers.ts），表里也没有手册里没有的章', () => {
  assert.deepEqual(
    titles.filter((t) => !chapterReaders.has(t)),
    [],
    '这几章没归类，谁都看不到：在 chapterReaders 里补上给谁看',
  );
  assert.deepEqual(
    [...chapterReaders.keys()].filter((t) => !titles.includes(t)),
    [],
    '表里这几章手册里没有：手册改了标题或删了章，表跟着改',
  );
});

test('五种级别各看到哪几章：页面 GET /api/guide 和 guide.read 的目录一样，正文和手册原文一样', async () => {
  const store = new Store(':memory:');
  const h = await startHttp(store);
  try {
    await h.enterSuperMode();
    const tools = ctxOf(store).tools;
    const seen = async (cookie: string) => {
      const page = guideView.parse(await (await h.send('/guide', undefined, cookie)).json());
      const who = stateActor(readAs(await (await h.send('/auth/state', undefined, cookie)).json(), {}));
      const toc = field(tools.read('guide.read', {}, who), '章节');
      assert.deepEqual(toc, page.sections.map((s) => s.title), '页面和助手给的章一样');
      for (const s of page.sections) assert.equal(s.body, manual.sections.find((m) => m.title === s.title)?.body, s.title);
      assert.equal(page.intro, manual.intro, '第一章之前的引言也给页面');
      return page.sections.map((s) => s.title);
    };
    assert.deepEqual(await seen(h.cookie), titles, '管理员看得到全部');
    for (const { level, name, sees } of levels) {
      const password = 'Fictional-' + level + '-123';
      assert.equal((await h.send('/auth/users', { name, password, level }, h.cookie)).status, 201, level);
      assert.deepEqual(await seen(await h.login(name, password)), sees, name);
    }
  } finally {
    await h.close();
    store.close();
  }
});

test('没权限的章对这个账号当不存在：按章名、“章 › 小节”、关键词都取不到，报错里列的章节也只有它能看的', () => {
  const store = new Store(':memory:');
  try {
    const tools = ctxOf(store).tools;
    const read = (section: string, who: Actor) => tools.read('guide.read', { section }, who);
    /** 找到了就是结果里点到的章；找不到（404）就是一章也没点到 */
    const named = (section: string, who: Actor) => {
      try {
        return chaptersNamed(read(section, who));
      } catch (e) {
        if (field(e, 'status') !== 404) throw e;
        return [];
      }
    };
    const cases = [
      { who: cashier, sees: cashierView, words: ['送货', '安排送货', '送货 › 安排送货', '备份', '管理员：设置'] },
      { who: staff, sees: businessView, words: ['财务', '收款和付款', '财务 › 收款和付款', '备份', '管理员：删除'] },
    ];
    for (const { who, sees, words } of cases) {
      for (const section of words)
        assert.deepEqual(named(section, who).filter((c) => !sees.includes(c)), [], who.name + '找“' + section + '”');
      assert.throws(
        () => read('管理员：删除', who),
        (e: unknown) => String(field(e, 'message')).endsWith('有这些章节：' + sees.join('、')),
        who.name + '：报错里只列它能看的章',
      );
    }
  } finally {
    store.close();
  }
});

test('guide.read（tools/guide.ts）：每一章要么整章给得完、要么给开头和小节目录，每一小节按“章 › 小节”或小节名都取得到全文', () => {
  const store = new Store(':memory:');
  try {
    const tools = ctxOf(store).tools;
    const read = (section: string) => readAs(tools.read('guide.read', { section }, admin), {});
    const headings = manual.sections.flatMap((s) => partsOf(s.body).subs.map((b) => b.heading));
    const once = (h: string) => headings.indexOf(h) === headings.lastIndexOf(h) && !titles.includes(h);
    const withToc: string[] = [];
    for (const s of manual.sections) {
      const { lead, subs } = partsOf(s.body);
      const got = read(s.title);
      assert.equal(got.章节, s.title);
      if (got.内容 !== undefined) assert.equal(got.内容, s.body, s.title + ' 整章给全');
      else {
        withToc.push(s.title);
        assert.deepEqual(got.小节, subs.map((b) => b.heading), s.title + ' 的小节目录按原顺序');
        assert.equal(got.开头 ?? '', lead, s.title + ' 第一个小标题之前的那段给全');
        assert.match(String(got.说明), / › 小节名/, '说清怎么取某一小节');
      }
      for (const b of subs) {
        assert.equal(read(s.title + ' › ' + b.heading).内容, b.body, s.title + ' › ' + b.heading + ' 给全文');
        if (once(b.heading)) assert.equal(read(b.heading).内容, b.body, '按小节名“' + b.heading + '”取');
      }
    }
    // 现在只有“财务”一章超长；手册改了以后一章都不超长，这条提醒把目录这条路另外测上
    assert.ok(withToc.length > 0, '真手册里没有超长的章了，目录这条路没测到');
  } finally {
    store.close();
  }
});

test('guide.read：不传章节给目录；标题对不上按关键词找小节；都没有说清有哪些；没登录 401', () => {
  const store = new Store(':memory:');
  try {
    const tools = ctxOf(store).tools;
    const toc = readAs(tools.read('guide.read', {}, admin), { 章节: z.array(z.string()) }).章节;
    assert.deepEqual(toc, titles);
    const backup = readAs(tools.read('guide.read', { section: '备份' }, admin), { 内容: z.string() });
    assert.equal(backup.章节, '备份');
    assert.ok(backup.内容.length > 0);
    assert.throws(() => tools.read('guide.read', { section: '虚构章节' }, admin), /有这些章节/);
    // 标题里没有的词（“收款”在“财务”一章的小标题里）按关键词在全文里找，不让模型一次次猜章节名
    const pay = readAs(tools.read('guide.read', { section: '收款' }, admin), {
      对得上的小节: z.array(z.looseObject({ 小节: z.string(), 内容: z.string() })),
    });
    assert.ok(pay.对得上的小节.some((b) => b.小节 === '财务 › 收款和付款' && b.内容.includes('收款')), JSON.stringify(pay).slice(0, 300));
    assert.throws(() => tools.read('guide.read', {}, null), (e: unknown) => field(e, 'status') === 401);
  } finally {
    store.close();
  }
});

test('GET /api/guide 拿不到是谁（没接账号）时 401，不给整份手册', async () => {
  const server = await listen(express().use('/api/guide', userManualRouter(undefined)));
  try {
    assert.equal((await fetch(server.api + '/guide')).status, 401);
  } finally {
    await server.close();
  }
});
