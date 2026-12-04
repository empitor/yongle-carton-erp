// 删除账号的确认窗把后果说全：助手里他的东西由助手的每日清理清掉，叫法和助手窗口、使用手册一样叫“聊天记录”。虚构账号。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deleteConfirm } from '../web/account-confirms.js';

test('删除账号确认窗说明：助手里他的聊天记录、附件、记忆和设置会在一天内清掉', () => {
  const user = { id: 'fictional-account', name: '虚构只读', level: 'viewer' as const, disabled: false };
  const confirm = deleteConfirm(user, { issued: () => {}, changed: () => {} });
  assert.match(confirm.text, /助手里他的聊天记录、附件、记忆和设置会在一天内清掉。/);
});
