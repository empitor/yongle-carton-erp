import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { passwordHint, passwordPattern } from '../../shared/core/index';

type PasswordProps = {
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  /** 这是要新设的密码：显示并检查密码规则。登录时不检查。 */
  rule?: boolean;
  autoFocus?: boolean;
};

/**
 * 密码输入框，右侧可切换显示（手机上输长密码时用得上）。只画框和按钮，标签由调用方给：
 * 编辑窗里包 FormField（label、required），登录和改密表单用下面的 LabeledPasswordField。
 */
export default function PasswordField({ value, onChange, autoComplete, rule, autoFocus }: PasswordProps) {
  const [show, setShow] = useState(false);
  return (
    <span className="password-field-box">
      <input
        type={show ? 'text' : 'password'}
        required
        maxLength={128}
        pattern={rule ? passwordPattern : undefined}
        title={rule ? passwordHint : undefined}
        autoComplete={autoComplete}
        autoCapitalize="none"
        spellCheck={false}
        placeholder={rule ? passwordHint : undefined}
        autoFocus={autoFocus}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <button
        type="button"
        className="password-toggle"
        aria-label={show ? '隐藏密码' : '显示密码'}
        aria-pressed={show}
        onClick={() => setShow((v) => !v)}
      >
        {show ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
      </button>
    </span>
  );
}

/** 登录、改密表单里的密码框：标签照所在表单（label.password-field），不带必填星号 */
export function LabeledPasswordField({ label, ...password }: PasswordProps & { label: string }) {
  return (
    <label className="password-field">
      {label}
      <PasswordField {...password} />
    </label>
  );
}
