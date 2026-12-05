import type { ReactNode } from 'react';

/**
 * 单据预览的滚动区：导出窗的预览、模板设置页的样张和 Word 排版都套这一层（paper.css 的 .paper-scroll）。
 * 只有这一层滚，里面的预览不另滚；能用键盘聚焦，才能用方向键上下、左右滚（手机上更明显）。
 * label 是读屏名；className 给各处自己的样子（边框、底色）。
 */
export default function PaperScroll({ label, className, children }: { label: string; className: string; children: ReactNode }) {
  return (
    <div className={'paper-scroll ' + className} role="region" aria-label={label} tabIndex={0}>
      {children}
    </div>
  );
}
