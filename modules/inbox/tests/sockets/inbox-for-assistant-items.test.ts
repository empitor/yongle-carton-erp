// 插座 inboxForAssistant 的 items：识别导入的命令读收件、转进 AI 导入（助手给导入记录读法、账号读法和识别导入的上传）。
// 读到的和页面一样（处理人写名字、建出的订单经导入记录读法）；转入只用给的上传和切换类型，已转过的回原来的工作区，
// 没有文件、没有编辑权限的不转。收件经插座的 inbox.add 放进去；内存库、虚构数据，上传换成记下来的替身。
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { z } from 'zod';
import { Store, type toolKit } from '../../../core/server/index.js';
import { inboxForAssistant } from '../../server/index.js';
import { actor, pageActor } from '../../../../tests/support/actor-fixture.js';
import { readAs } from '../../../../tests/support/read-result.js';

const bytes = Buffer.from('虚构送货单图片');
const needs = {
  records: { importedOrders: () => new Map(), importSources: () => [] },
  accounts: { listAccounts: () => [{ id: actor.id, name: actor.name }] },
};

/** 经插座的 inbox.add 放进一条收件：给 fileName 是一份附件，不给是一段文字；回编号 */
function add(store: Store, fileName?: string) {
  const meta = { id: randomUUID(), name: fileName ?? '', mime: 'image/png', size: bytes.byteLength, sha256: 'x'.repeat(64) };
  const unused = () => {
    throw new Error('放进收件箱不用这一样');
  };
  const conversation: toolKit.ToolConversation = {
    threadId: randomUUID(), requestId: randomUUID(), page: '', files: fileName ? [meta] : [],
    open: () => ({ meta, bytes }), slot: unused, check: () => actor, signal: new AbortController().signal, emit: () => {},
  };
  const tool = inboxForAssistant.tools.find((t) => t.name === 'inbox.add');
  const ctx = { store, services: { ...needs, inbox: { records: needs.records, orders: { input: unused, create: unused } } } };
  const talk = { ...ctx, tools: { read: unused, prepare: unused, commit: unused, recordCard: unused }, conversation };
  return readAs(tool?.confirmed?.(talk, fileName ? { attachmentId: meta.id } : { text: '虚构客户说月底对账' }), { id: z.number() }).id;
}

/** 识别导入的上传替身：记下传了什么，新建的工作区类型是 order，切换类型改 mode */
function uploads() {
  const sent: { name: string; size: number; mode?: string }[] = [];
  const switched: { id: string; raw: unknown }[] = [];
  return {
    sent,
    switched,
    imports: {
      upload: async (buffer: Buffer, name: string, _isolate?: boolean, mode?: 'order' | 'arrival') => {
        sent.push({ name, size: buffer.byteLength, mode });
        return { workspace: { id: 'ws-' + sent.length, revision: 1, mode: 'order' } };
      },
      setMode: (id: string, raw: unknown) => (switched.push({ id, raw }), { id, revision: 2, mode: 'arrival' }),
    },
  };
}

function withStore(work: (store: Store) => Promise<void> | void) {
  const store = new Store(':memory:');
  return Promise.resolve(work(store)).finally(() => store.close());
}

test('items.get：和页面看到的一样（文件名、待处理、版本）；没有这条报 404', () =>
  withStore((store) => {
    const id = add(store, '虚构送货单.png');
    const item = inboxForAssistant.items(store, needs).get(id);
    assert.equal(item.id, id);
    assert.equal(item.fileName, '虚构送货单.png');
    assert.equal(item.status, 'pending');
    assert.throws(() => inboxForAssistant.items(store, needs).get(id + 99), (e: unknown) => e instanceof Error && 'status' in e && e.status === 404);
  }));

test('items.toImport：原件交给给的上传，类型不对先切换；收件记成已处理；再转回原来的工作区，不重传', () =>
  withStore(async (store) => {
    const id = add(store, '虚构送货单.png');
    const items = inboxForAssistant.items(store, needs);
    const { sent, switched, imports } = uploads();
    const { version } = items.get(id);
    const done = await items.toImport(id, { kind: 'arrival', expectedVersion: version }, actor, imports);
    assert.equal(done.workspaceId, 'ws-1');
    assert.deepEqual(sent, [{ name: '虚构送货单.png', size: bytes.byteLength, mode: 'arrival' }]);
    assert.deepEqual(switched, [{ id: 'ws-1', raw: { expectedRevision: 1, mode: 'arrival' } }]);
    const after = items.get(id);
    assert.equal(after.status, 'converted');
    assert.equal(after.handledByName, actor.name, '处理人写名字');
    const again = await items.toImport(id, { kind: 'arrival', expectedVersion: version }, actor, imports);
    assert.equal(again.workspaceId, 'ws-1');
    assert.equal(sent.length, 1, '已转过的不重传');
  }));

test('items.toImport：没有文件的、没有编辑权限的不转，也不上传', () =>
  withStore(async (store) => {
    const items = inboxForAssistant.items(store, needs);
    const { sent, imports } = uploads();
    const text = add(store);
    await assert.rejects(items.toImport(text, { kind: 'order', expectedVersion: items.get(text).version }, actor, imports), /没有文件/);
    const file = add(store, '虚构订单.png');
    const viewer = pageActor({ id: 'fictional-viewer', name: '虚构只读', permissions: [] });
    await assert.rejects(items.toImport(file, { kind: 'order', expectedVersion: 1 }, viewer, imports), (e: unknown) => e instanceof Error && 'status' in e && e.status === 403);
    assert.deepEqual(sent, []);
    assert.equal(items.get(file).status, 'pending');
  }));
