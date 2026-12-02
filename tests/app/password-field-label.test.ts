// 密码框（modules/core/web/PasswordField.tsx）只画框和显示按钮，标签由调用方包：新建账号窗的“初始密码”包 FormField，
// 和“用户名”“级别”同一个标签样子、带必填星号，外层是 label.field（必填引导和界面检查按它找）；
// 改密表单照旧包 label.password-field、不带星号。渲染成 HTML，虚构数据。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CreateDialog } from '../../modules/accounts/web/AccountDialogs.js';
import ChangePasswordForm from '../../src/ChangePasswordForm.js';
import { PasswordField, SlotProvider } from '../../modules/core/web/index.js';

/** 一个字段的标签那一段：标签外层的 class、有没有星号 */
function labelOf(html: string, text: string) {
  const at = html.indexOf('>' + text);
  assert.ok(at > 0, '没有“' + text + '”这个字段');
  const open = html.lastIndexOf('<label', at);
  return { outer: /class="([^"]*)"/.exec(html.slice(open))?.[1], starred: /^[^<]*<em class="required-mark"/.test(html.slice(at + 1)) };
}

test('新建账号窗的“初始密码”和“用户名”“级别”同一个标签样子、带星号', () => {
  const html = renderToStaticMarkup(h(CreateDialog, { close: () => {}, done: () => {} }));
  const expected = { outer: 'field form-field span-1', starred: true };
  for (const name of ['用户名', '初始密码', '级别']) assert.deepEqual(labelOf(html, name), expected, name);
  assert.match(html, /初始密码<em[^>]*>\*<\/em><\/span><span class="password-field-box"><input type="password" required=""/);
});

test('改密表单的密码框照旧：label.password-field、不带星号', () => {
  const html = renderToStaticMarkup(h(ChangePasswordForm, { onDone: () => {} }));
  for (const name of ['当前密码', '新密码']) assert.deepEqual(labelOf(html, name), { outer: 'password-field', starred: false }, name);
});

test('密码框自己不画标签，只有框和显示按钮；不传规则时不带 pattern/title/placeholder/maxLength，传了才带上', () => {
  const plain = renderToStaticMarkup(h(PasswordField, { value: '', onChange: () => {}, autoComplete: 'new-password' }));
  assert.match(plain, /^<span class="password-field-box"><input [^>]*><button type="button" class="password-toggle"/);
  assert.doesNotMatch(plain, /<label/);
  assert.doesNotMatch(plain, /\b(pattern|title|placeholder|maxLength)=/);

  const limited = renderToStaticMarkup(h(PasswordField, { value: '', onChange: () => {}, autoComplete: 'current-password', maxLength: 96 }));
  assert.match(limited, /maxLength="96"/);

  const slotted = renderToStaticMarkup(
    h(SlotProvider, { value: { passwordMaxLength: 128 } }, h(PasswordField, { value: '', onChange: () => {}, autoComplete: 'current-password' })),
  );
  assert.match(slotted, /maxLength="128"/);

  const ruled = renderToStaticMarkup(
    h(PasswordField, {
      value: '',
      onChange: () => {},
      autoComplete: 'new-password',
      rule: { pattern: '[A-Za-z]{8,64}', hint: '虚构密码提示', maxLength: 64 },
    }),
  );
  assert.match(ruled, /pattern="\[A-Za-z\]\{8,64\}"/);
  assert.match(ruled, /title="虚构密码提示"/);
  assert.match(ruled, /placeholder="虚构密码提示"/);
  assert.match(ruled, /maxLength="64"/);
});
