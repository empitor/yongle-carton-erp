// 删会话（manager.removeThread）：清掉这个会话的消息、附件、没执行的卡片和运行记录，审计留着；只能删自己的。内存库、虚构数据。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assistantFixture } from '../support/assistant-fixture.js';
import { actor } from '../support/actor-fixture.js';
import {
  assistantAuditRows,
  seedAttachment,
  seedMessage,
  seedPreview,
  seedRun,
  threadLeftovers,
} from '../../modules/assistant/tests/assistant-support-fixture.js';

test('删除会话会清理消息、附件、未执行方案和运行记录，并保留审计', () => {
  const f = assistantFixture();
  try {
    const t = f.manager.create(actor);
    const attachmentId = seedAttachment(f.store, { threadId: t.id, userId: actor.id, name: '测试.txt', mime: 'text/plain', kind: 'text', size: 4, bytes: null });
    seedMessage(f.store, { threadId: t.id, role: 'user', text: '测试消息', attachmentIds: [attachmentId] });
    seedPreview(f.store, { threadId: t.id, userId: actor.id, binding: 'binding' });
    seedRun(f.store, { threadId: t.id, userId: actor.id, state: 'completed' });

    f.manager.removeThread(t.id, actor);

    assert.throws(() => f.manager.view(t.id, actor), /不存在|不属于/);
    assert.deepEqual(threadLeftovers(f.store, t.id), {
      assistant_threads: 0,
      assistant_messages: 0,
      assistant_attachments: 0,
      assistant_previews: 0,
      assistant_runs: 0,
    });
    assert.equal(assistantAuditRows(f.store, { threadId: t.id, tool: 'conversation.delete' }).length, 1);
    assert.equal(
      f.manager.state(actor).threads.some((row) => row.id === t.id),
      false,
    );
    assert.deepEqual(f.store.db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally {
    f.close();
  }
});

test('其他账号不能删除他人会话，重复删除返回不存在', () => {
  const f = assistantFixture();
  try {
    const t = f.manager.create(actor);
    assert.throws(
      () => f.manager.removeThread(t.id, { ...actor, id: 'other-user' }),
      /不存在|不属于/,
    );
    f.manager.removeThread(t.id, actor);
    assert.throws(() => f.manager.removeThread(t.id, actor), /不存在|不属于/);
  } finally {
    f.close();
  }
});

