import { useLayoutEffect, type RefObject } from 'react';
import { useIsPhone } from '../../core/web/index';
import { sendsOnEnter } from './composer-keys';
import type { AssistantSpeech, AssistantUploads } from './assistant-types';

type Props = {
  composer: RefObject<HTMLTextAreaElement | null>;
  message: string;
  setMessage: (message: string) => void;
  busy: boolean;
  speech: AssistantSpeech;
  uploads: AssistantUploads;
  /** 发送按钮能不能点；回车发送的条件和它一样 */
  canSend: boolean;
  onSend: () => void;
};

/** 输入框：电脑上回车发送、Shift+回车换行（手机回车换行）；粘贴图片当附件；默认一行，字多了长高 */
export function ComposerInput({ composer, message, setMessage, busy, speech, uploads, canSend, onSend }: Props) {
  const phone = useIsPhone();
  useFitHeight(composer, message);
  return (
    <textarea
      ref={composer}
      aria-label="给小甬小勒的消息"
      rows={1}
      value={message}
      maxLength={6000}
      disabled={busy}
      // 输入框只有一行、助手面板窄时只剩 100 多像素：提示字只写放得下的，电脑上怎么换行放进悬停提示
      // （问什么，上面的开场白有例子）
      placeholder={phone ? '输入消息' : '回车发送'}
      title={phone ? undefined : '回车发送，Shift+回车换行'}
      onChange={(e) => setMessage(e.target.value)}
      onKeyDown={(e) => {
        if (!sendsOnEnter({ ...e, isComposing: e.nativeEvent.isComposing }, phone)) return;
        // 不该发的时候回车也不换行
        e.preventDefault();
        if (canSend) onSend();
      }}
      onPaste={(e) => {
        if (speech.active) return;
        const images = pastedImages(e.clipboardData);
        if (images.length) {
          e.preventDefault();
          void uploads.add(images);
        }
      }}
    />
  );
}

/**
 * 输入框高度跟着内容：先收成一行再按 scrollHeight 量（加上下边线），上下限交给 composer.css 的
 * min-height、max-height（超过上限就滚动）。内容变了（打字、语音识别填进来、发送后清空）和输入框变宽变窄
 * （拖面板、换停靠方式）时重量。
 */
function useFitHeight(composer: RefObject<HTMLTextAreaElement | null>, message: string) {
  useLayoutEffect(() => {
    if (composer.current) fitHeight(composer.current);
  }, [composer, message]);
  useLayoutEffect(() => {
    const box = composer.current;
    if (!box) return;
    let width = box.clientWidth;
    const watcher = new ResizeObserver(() => {
      if (box.clientWidth === width) return;
      width = box.clientWidth;
      fitHeight(box);
    });
    watcher.observe(box);
    return () => watcher.disconnect();
  }, [composer]);
}

function fitHeight(box: HTMLTextAreaElement) {
  box.style.height = 'auto';
  box.style.height = box.scrollHeight + box.offsetHeight - box.clientHeight + 'px';
}

/** 剪贴板里的图片当附件：起名“剪贴板-时间-序号.扩展名” */
function pastedImages(clipboard: DataTransfer) {
  return [...clipboard.items]
    .filter((i) => i.kind === 'file' && i.type.startsWith('image/'))
    .map((i) => i.getAsFile())
    .filter((f): f is File => !!f)
    .map(
      (f, i) =>
        new File(
          [f],
          '剪贴板-' + Date.now() + '-' + i + '.' + (f.type === 'image/jpeg' ? 'jpg' : f.type === 'image/webp' ? 'webp' : 'png'),
          { type: f.type },
        ),
    );
}
