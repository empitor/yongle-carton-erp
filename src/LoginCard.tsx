import type { ReactNode } from 'react';
import { BrandLogo, Hint, useAuthState } from '../modules/core/web/index';
import { importWebForApp } from '../modules/import/web/index';
import { FilingLine } from './FilingLine';

/* 登录页、强制改密页共用的外框和出错提示。 */

/** 居中的卡片：公司商标和名称、这一步的标题和一句说明；安卓 App 分享来的文件在等登录时说一句；最底部是备案号（有才显示） */
export function LoginCard({ title, subtitle, children }: { title?: string; subtitle: string; children: ReactNode }) {
  const filing = useAuthState()?.filing;
  const shareNote = importWebForApp.useAppShareAccount(null);
  return (
    <main className="login-screen" data-agent-private>
      <section className="login-card">
        <header className="login-head">
          <BrandLogo size={56} />
          <h1>宁波甬勒包装制品有限公司</h1>
          {title && <h2>{title}</h2>}
          <p>{subtitle}</p>
        </header>
        {shareNote && <Hint role="status">{shareNote}</Hint>}
        {children}
      </section>
      <FilingLine filing={filing} />
    </main>
  );
}

export function LoginAlert({ text }: { text: string }) {
  if (!text) return null;
  return (
    <p className="form-alert" role="alert">
      {text}
    </p>
  );
}
