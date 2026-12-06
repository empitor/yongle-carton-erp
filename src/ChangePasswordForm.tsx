import { useState } from 'react';
import { PASSWORD_MAX_LENGTH, passwordHint, passwordPattern } from '../modules/accounts/shared/index';
import { errorMessage } from '../modules/core/shared/index';
import { LabeledPasswordField } from '../modules/core/web/index';
import { accountsWebForApp } from '../modules/accounts/web/index';

/**
 * 右上角“修改密码”和临时密码登录后的强制改密共用。
 * 放在窗口里时传 id 和 hideSubmit：提交按钮放到窗口底栏（`<button form={id}>`），onBusyChange 告诉底栏在不在保存。
 */
export default function ChangePasswordForm({
  currentLabel = '当前密码',
  submitLabel = '保存新密码',
  onDone,
  id,
  hideSubmit = false,
  onBusyChange,
}: {
  currentLabel?: string;
  submitLabel?: string;
  onDone: () => void;
  id?: string;
  hideSubmit?: boolean;
  onBusyChange?: (busy: boolean) => void;
}) {
  const [current, setCurrent] = useState(''),
    [next, setNext] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusyState] = useState(false);
  const setBusy = (value: boolean) => {
    setBusyState(value);
    onBusyChange?.(value);
  };
  return (
    <form
      id={id}
      className="auth-form"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        setError('');
        try {
          await accountsWebForApp.changePassword(current, next);
          onDone();
        } catch (failure) {
          setError(errorMessage(failure));
        } finally {
          setBusy(false);
        }
      }}
    >
      <LabeledPasswordField
        label={currentLabel}
        value={current}
        onChange={setCurrent}
        autoComplete="current-password"
        maxLength={PASSWORD_MAX_LENGTH}
        autoFocus
      />
      <LabeledPasswordField
        label="新密码"
        value={next}
        onChange={setNext}
        autoComplete="new-password"
        rule={{ pattern: passwordPattern, hint: passwordHint, maxLength: PASSWORD_MAX_LENGTH }}
      />
      {error && (
        <p className="form-alert" role="alert">
          {error}
        </p>
      )}
      {!hideSubmit && (
        <button className="primary" disabled={busy}>
          {busy ? '正在保存…' : submitLabel}
        </button>
      )}
    </form>
  );
}
