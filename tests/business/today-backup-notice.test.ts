// 今日页“自动备份失败”那句（src/records/TodayQueue.tsx 的 backupFailedText）：时间按北京时间写，
// 管理员看到怎么处理，别的账号处理不了，后半句只写“请告诉管理员。”；登录状态还没读到时不出这句。纯函数，虚构时间和账号。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { backupFailedText } from '../../src/records/TodayQueue.js';

const at = '2026-11-28T01:00:00.000Z';
const admin = { actor: { id: 'fictional-admin', name: '虚构管理员', role: 'super_admin' as const, permissions: [] } };
const staff = { actor: { id: 'fictional-staff', name: '虚构业务员', role: 'admin' as const, permissions: ['business:edit' as const] } };

test('自动备份失败：管理员看到怎么处理，别的账号只请他告诉管理员', () => {
  assert.equal(backupFailedText(at, admin), '自动备份失败（2026/11/28 09:00:00）。请检查磁盘空间或备份目录权限，并尽快手动备份。');
  assert.equal(backupFailedText(at, staff), '自动备份失败（2026/11/28 09:00:00）。请告诉管理员。');
});

test('自动备份失败：登录状态还没读到时不出这句（今日数据先到时，管理员不会先闪一下“请告诉管理员。”）；没失败也不出', () => {
  assert.equal(backupFailedText(at, null), '');
  assert.equal(backupFailedText(null, admin), '');
});
