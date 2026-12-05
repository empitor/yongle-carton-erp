import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { errorMessage } from '../../core/shared/index';
import { drawPdfPage, openPdf, type PdfDocument } from '../../core/web/index';
import { readAttachmentBytes } from './assistant-api';
import type { ChatAttachment } from './assistant-types';
import type { Size } from './attachment-zoom';

/**
 * 附件预览里正在看的这一份：文本读出原文，PDF 用 modules/core/web 的公共件打开、按页码和缩放画到画布上；
 * 换一份附件时页码、内容和出错都从头来。图片和 Office 文件不用读，由页面直接显示或给下载。
 * 缩放由页面定（attachment-zoom.ts）：scale 是按页面原宽的倍数，还不知道时是 null、先不画；
 * 翻到的这一页原始多大经 pageSize 交给页面，用来算“适合窗口”。
 */
export function useAttachmentDocument(file: ChatAttachment, scale: number | null, pageSize: (size: Size) => void) {
  const [page, setPage] = useState(1),
    [pages, setPages] = useState(0),
    [error, setError] = useState(''),
    [text, setText] = useState(''),
    [loading, setLoading] = useState(false),
    [pdf, setPdf] = useState<PdfDocument | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  // 预览窗口的附件列表打开时就定了（GlobalAssistant 的 previewFiles），同一份附件一直是同一个对象：换了 file 就是换了附件
  useEffect(() => {
    setPdf(null);
    setPage(1);
    setPages(0);
    setText('');
    setError('');
    if (file.deleted) {
      setError('附件已删除。');
      return;
    }
    setLoading(false);
    if (file.kind !== 'pdf' && file.kind !== 'text') return;
    return openDocument(file, {
      setText,
      setLoading,
      setError,
      opened: (doc) => {
        setPdf(doc);
        setPages(doc.numPages);
      },
    });
  }, [file]);
  const measured = useEffectEvent(pageSize);
  // 这一页原始多大（按 1 倍、算上旋转）
  useEffect(() => {
    if (!pdf) return;
    let live = true;
    void pdf.getPage(page).then(
      (p) => {
        const { width, height } = p.getViewport({ scale: 1 });
        if (live) measured({ width, height });
      },
      () => {
        // 读不出这一页：下面画的时候会报“PDF页面渲染失败”，这里不另说
      },
    );
    return () => {
      live = false;
    };
  }, [pdf, page]);
  useEffect(
    () =>
      pdf && scale !== null
        ? drawPdfPage(pdf, { page, canvas, scale: () => scale, failed: () => setError('PDF页面渲染失败。请下载原文件查看。') })
        : undefined,
    [pdf, page, scale],
  );
  return { page, setPage, pages, error, setError, text, loading, canvas };
}

type OpenHandlers = {
  setText: (text: string) => void;
  setLoading: (loading: boolean) => void;
  setError: (message: string) => void;
  opened: (doc: PdfDocument) => void;
};

/** 读附件原文件：文本直接解码，PDF 交给公共件打开。返回停下这次读取的函数（换附件、关预览时调）。 */
function openDocument(file: ChatAttachment, on: OpenHandlers) {
  let live = true,
    opening: ReturnType<typeof openPdf> | undefined;
  const c = new AbortController();
  on.setLoading(true);
  void (async () => {
    try {
      const bytes = await readAttachmentBytes(file, c.signal);
      if (file.kind === 'text') {
        if (live) on.setText(new TextDecoder().decode(bytes));
        return;
      }
      opening = openPdf(bytes);
      const doc = await opening.promise;
      if (!live) return void (await opening.destroy());
      on.opened(doc);
    } catch (e) {
      if (live) on.setError('预览失败：' + errorMessage(e) + '。可尝试下载原文件核对。');
    } finally {
      if (live) on.setLoading(false);
    }
  })();
  return () => {
    live = false;
    c.abort();
    void opening?.destroy().catch(() => {
      // 关预览、换附件时收拾 pdf.js 的加载：收拾不成也不影响页面，这份已经不显示了
    });
  };
}
