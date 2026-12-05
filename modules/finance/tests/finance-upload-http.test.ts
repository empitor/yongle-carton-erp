// 财务的上传和原件下载走真实 HTTP：发票原件上传、取回（按文件头认类型、按内容去重、内联或下载），
// 银行流水和工资表上传（原始字节 + 查询参数），以及登录、页面凭证、权限、空文件和超限的拒绝。
// 全部是虚构数据，只用内存库。
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { z } from 'zod';
import { Store } from '../../core/server/index.js';
import { startHttp } from '../../../tests/support/http-fixture.js';
import { newSettings } from '../../../tests/finance/finance-fixture.js';

const password = 'Fictional-upload-password';
const period = '2026-10';
const saved = z.object({ id: z.number(), sha256: z.string(), filename: z.string(), media_type: z.string(), size: z.number() });
const failed = z.object({ message: z.string() });
/** PNG 文件头 8 字节加几字节虚构内容 */
const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from('虚构图片')]);
const pdf = Buffer.from('%PDF-1.7 虚构发票');
const unknown = Buffer.from('虚构的不认识的文件');

type Session = { cookie: string; csrf: string | null };

/** 起服务、启用财务（虚构客户、供应商、银行账户编号都是 1），建一个虚构出纳；work 拿到发上传和下载的办法 */
async function served(
  work: (o: {
    store: Store;
    admin: Session;
    cashier: Session;
    upload: (path: string, query: Record<string, string>, bytes: Buffer, who?: Session, type?: string) => Promise<Response>;
    download: (id: number, cookie?: string) => Promise<Response>;
  }) => Promise<void>,
) {
  const store = new Store(':memory:');
  const h = await startHttp(store, { admin: { name: '虚构上传管理员', password } });
  try {
    newSettings(store, period);
    await h.enterSuperMode();
    const created = await h.send('/auth/users', { name: '虚构出纳', password, level: 'cashier' }, h.cookie);
    assert.equal(created.status, 201, '建虚构出纳');
    const admin: Session = { cookie: h.cookie, csrf: h.auth.csrf };
    const cashier: Session = { cookie: await h.login('虚构出纳', password), csrf: h.auth.csrf };
    const upload = (path: string, query: Record<string, string>, bytes: Buffer, who = admin, type = 'application/octet-stream') =>
      fetch(h.api + '/finance' + path + '?' + new URLSearchParams({ requestId: randomUUID(), ...query }), {
        method: 'POST',
        headers: { 'Content-Type': type, Cookie: who.cookie, ...(who.csrf ? { 'X-ERP-Auth-Token': who.csrf } : {}) },
        body: new Uint8Array(bytes),
      });
    const download = (id: number, cookie = admin.cookie) =>
      fetch(h.api + '/finance/attachments/' + id, { headers: cookie ? { Cookie: cookie } : {} });
    await work({ store, admin, cashier, upload, download });
  } finally {
    await h.close();
    store.close();
  }
}

const count = (store: Store, table: 'fin_attachments') => Number(store.db.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n);

test('发票原件经 HTTP 上传：按文件头认类型、同一内容只存一份，取回的字节和文件名对得上', async () => {
  await served(async ({ store, cashier, upload, download }) => {
    const first = await upload('/attachments/upload', { filename: '虚构发票 一.png' }, png);
    assert.equal(first.status, 200);
    const image = saved.parse(await first.json());
    assert.deepEqual(
      { filename: image.filename, media_type: image.media_type, size: image.size },
      { filename: '虚构发票 一.png', media_type: 'image/png', size: png.length },
    );
    const again = saved.parse(await (await upload('/attachments/upload', { filename: '换了名字.png' }, png)).json());
    assert.deepEqual(again, image, '同一内容再传回原来那份，文件名不变');
    assert.equal(count(store, 'fin_attachments'), 1);

    const shown = await download(image.id);
    assert.equal(shown.status, 200);
    assert.equal(shown.headers.get('content-type'), 'image/png');
    assert.equal(shown.headers.get('content-disposition'), "inline; filename*=UTF-8''" + encodeURIComponent('虚构发票 一.png'));
    assert.deepEqual(Buffer.from(await shown.arrayBuffer()), png);
    assert.equal((await download(image.id, cashier.cookie)).status, 200, '出纳有财务查看权限，能看原件');

    const scan = saved.parse(await (await upload('/attachments/upload', { filename: '虚构发票.pdf' }, pdf)).json());
    assert.equal(scan.media_type, 'application/pdf');
    assert.match(String((await download(scan.id)).headers.get('content-type')), /^application\/pdf/);

    const other = saved.parse(await (await upload('/attachments/upload', { filename: '虚构附件.bin' }, unknown)).json());
    assert.equal(other.media_type, 'application/octet-stream', '认不出的文件头按通用二进制存');
    const attached = await download(other.id);
    const disposition = String(attached.headers.get('content-disposition'));
    assert.match(disposition, /^attachment;/, '认不出的只给下载、不在页面里打开');
    assert.ok(disposition.endsWith("filename*=UTF-8''" + encodeURIComponent('虚构附件.bin')), '下载的文件名是存的中文名');
    assert.deepEqual(Buffer.from(await attached.arrayBuffer()), unknown);
  });
});

test('发票原件上传和取回的拒绝：没登录、没页面凭证、出纳没有财务编辑权限、空文件、坏文件名、超过 20MB、编号不存在', async () => {
  await served(async ({ store, admin, cashier, upload, download }) => {
    const reject = async (response: Response, status: number, message?: RegExp) => {
      assert.equal(response.status, status);
      if (message) assert.match(failed.parse(await response.json()).message, message);
      else await response.arrayBuffer();
    };
    const query = { filename: '虚构发票.png' };
    await reject(await upload('/attachments/upload', query, png, { cookie: '', csrf: admin.csrf }), 401);
    await reject(await upload('/attachments/upload', query, png, { cookie: admin.cookie, csrf: null }), 403);
    await reject(await upload('/attachments/upload', query, png, cashier), 403);
    await reject(await upload('/attachments/upload', query, Buffer.alloc(0)), 422, /请上传文件字节/);
    // 上传入口只收原始字节，别的格式在入口就被拦下
    await reject(await upload('/attachments/upload', query, png, admin, 'text/plain'), 415, /请使用 JSON 请求/);
    // 标成 JSON 的字节先被全局的 JSON 解析拒掉，到不了保存
    await reject(await upload('/attachments/upload', query, png, admin, 'application/json'), 400, /JSON 格式错误/);
    await reject(await upload('/attachments/upload', { filename: '../虚构.png' }, png), 422, /附件名称或大小不合法/);
    await reject(await upload('/attachments/upload', { filename: '虚构\n发票.png' }, png), 422, /附件名称或大小不合法/);
    await reject(await upload('/attachments/upload', query, Buffer.alloc(20 * 1024 * 1024 + 1, 1)), 413);
    assert.equal(count(store, 'fin_attachments'), 0, '被拒的一份都没存');

    await reject(await download(1, ''), 401);
    await reject(await download(999), 404);
  });
});

test('银行流水和工资表经 HTTP 上传：查询参数带列映射和期间，重复的流水跳过；权限和坏参数被拒', async () => {
  await served(async ({ store, admin, cashier, upload }) => {
    const statement = Buffer.from(
      ['日期,金额,流水号,对方,摘要', '2026-10-08,1200.50,虚构流水一,虚构客户,虚构收款', '2026-10-09,-300,虚构流水二,虚构供应商,虚构付款'].join('\n'),
    );
    const bankQuery = {
      accountId: '1',
      format: 'csv',
      skipHeader: '1',
      mapping: JSON.stringify({ date: 1, amount: 2, reference: 3, party: 4, description: 5 }),
    };
    const imported = await upload('/bank/upload', bankQuery, statement, cashier);
    assert.equal(imported.status, 200, '出纳能导入银行流水');
    assert.deepEqual(await imported.json(), { imported: 2, duplicates: 0 });
    assert.deepEqual(await (await upload('/bank/upload', bankQuery, statement, cashier)).json(), { imported: 0, duplicates: 2 });
    assert.deepEqual(
      store.db.prepare('SELECT date,amount_cents,reference,party_name FROM fin_bank_rows ORDER BY id').all().map((r) => ({ ...r })),
      [
        { date: '2026-10-08', amount_cents: 120050, reference: '虚构流水一', party_name: '虚构客户' },
        { date: '2026-10-09', amount_cents: -30000, reference: '虚构流水二', party_name: '虚构供应商' },
      ],
    );
    const badMapping = await upload('/bank/upload', { ...bankQuery, mapping: '{不是 JSON' }, statement, cashier);
    assert.equal(badMapping.status, 422);
    assert.match(failed.parse(await badMapping.json()).message, /列映射不是有效 JSON/);

    const payroll = Buffer.from(
      [
        '工号,姓名,部门,科目,应发,个人社保,个人公积金,个税,实发,单位社保,单位公积金',
        'E1,虚构甲,虚构部门,560204,300.00,0,0,0,300.00,0,0',
      ].join('\n'),
    );
    const payrollQuery = { period, format: 'csv' };
    const refused = await upload('/payroll/upload', payrollQuery, payroll, cashier);
    assert.equal(refused.status, 403, '出纳没有结账权限，不能导工资表');
    await refused.arrayBuffer();
    const sheet = await upload('/payroll/upload', payrollQuery, payroll, admin);
    assert.equal(sheet.status, 200);
    await sheet.arrayBuffer();
    assert.deepEqual(
      store.db.prepare('SELECT period,employee_id,gross FROM fin_payroll').all().map((r) => ({ ...r })),
      [{ period, employee_id: 'E1', gross: 30000 }],
    );
  });
});
