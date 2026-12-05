// 导出文件的下载和预览：导出窗口和订货单窗口共用（拆出来，两个窗口就不用互相引用）
import { useEffect, useRef, useState } from 'react';
import type { DocumentExportStatus } from '../shared/index';
import { errorMessage } from '../../core/shared/index';
import { completeExport, downloadExportFile } from './document-api';
import { FormMessage } from '../../core/web/index';
import { emit, useSaveFile, type FileSaver } from '../../core/web/index';

/** 一份导出好的文件：下载地址、校验值、文件名、导出编号，交付后改不改状态 */
type ExportedFile = Pick<DocumentExportStatus, 'url' | 'sha256' | 'filename' | 'exportId' | 'markOrdered' | 'markShipped'>;
/** 文件存好后单据状态怎么变（浏览器下载、安卓 App 存进手机“下载”都说得通）：导出窗、订货单窗、文件卡片共用 */
export const afterSaved = {
  ordered: '文件存好后变成待到货',
  shipped: '文件存好后出库、扣成品库存，送货单变“送货中”',
};
/** 预览 Word 排版拿到的文件内容；exportId 只当刷新的键 */
export type WordFile = { bytes: ArrayBuffer; exportId: string };
/** 浏览器里画不出 Word 排版时给人看的话（导出窗、模板设置的预览共用）：预览不出来不影响导出 */
export const WORD_PREVIEW_FAILED = 'Word 排版预览没有显示出来，不影响导出。可以直接导出，再用 Word 或 WPS 打开核对。';

/**
 * 画 Word 排版没成：给人看中文的 WORD_PREVIEW_FAILED。排版库的英文原话（如 Can't find end of central directory）
 * 不给人看，只写进浏览器控制台留作排查线索。
 */
export function wordPreviewFailed(e: unknown) {
  console.warn('[Word 排版预览] ' + errorMessage(e));
  return WORD_PREVIEW_FAILED;
}

/**
 * 下载、核对校验值、用 save 保存好（useSaveFile：浏览器下载，安卓 App 里存进手机“下载”），
 * 再告诉服务端交付完成（这时才改业务状态）；没存成就不改
 */
export async function deliverBusinessFile(file: Pick<ExportedFile, 'url' | 'sha256' | 'filename' | 'exportId'>, save: FileSaver) {
  if (!/^\/api\/documents\/[a-f0-9-]+\/file$/.test(file.url)) throw new Error('下载地址无效。');
  const { bytes, type } = await downloadExportFile(file.url),
    hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('');
  if (hash !== file.sha256) throw new Error('文件校验失败，未修改业务状态。');
  await save(bytes, type, file.filename);
  const result = await completeExport(file.exportId, hash);
  emit('erp-business-changed');
  return result;
}
export function ExportFileCard({ file }: { file: ExportedFile }) {
  const save = useSaveFile();
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(''),
    [failed, setFailed] = useState(false);
  return (
    <div className="export-file-card">
      <strong>{file.filename}</strong>
      <span>
        {file.markOrdered
          ? afterSaved.ordered
          : file.markShipped
            ? afterSaved.shipped
            : '重复下载不改变库存及实物状态'}
      </span>
      <button
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await deliverBusinessFile(file, save);
            setFailed(false);
            setMessage('文件已交付。');
          } catch (e) {
            // 服务端的原话照原样显示（例如文件过期、这份订货单已作废），不显示成交付成功
            setFailed(true);
            setMessage(errorMessage(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? '正在交付…' : '下载文件'}
      </button>
      {message &&
        (failed ? (
          <FormMessage>{message}</FormMessage>
        ) : (
          <p role="status">{message}</p>
        ))}
    </div>
  );
}

export function WordFilePreview({ file }: { file: WordFile }) {
  const target = useRef<HTMLDivElement>(null),
    [error, setError] = useState('');
  // 换了一份预览（exportId 变了）才重画；画的时候取最新的文件内容
  const latest = useRef(file);
  useEffect(() => {
    latest.current = file;
  });
  useEffect(() => {
    let active = true;
    const element = target.current;
    if (!element) return;
    void (async () => {
      try {
        const { renderAsync } = await import('docx-preview');
        if (active)
          await renderAsync(latest.current.bytes, element, undefined, {
            className: 'erp-word',
            inWrapper: true,
            renderAltChunks: false,
            ignoreLastRenderedPageBreak: false,
          });
      } catch (e) {
        if (active) setError(wordPreviewFailed(e));
      }
    })();
    return () => {
      active = false;
    };
  }, [file.exportId]);
  return (
    <>
      <FormMessage>{error}</FormMessage>
      <p className="adm-muted adm-word-note">
        这是服务端生成的 Word 排版。浏览器不模拟 Word 自动分页，最终打印分页以办公软件为准。
      </p>
      <div className="word-file-preview" ref={target} />
    </>
  );
}
