import { useEffect, useRef, useState } from 'react';

/**
 * 附件预览的缩放（图片和 PDF 共用一套）：100% 是原始尺寸（图片按像素、PDF 按页面原宽），
 * “适合窗口”是宽和高都放得下预览区；刚打开、换一份附件时是“适合窗口”，窗口变大变小跟着重算。
 * 图片适合窗口时只缩不放（小图放大会发糊），PDF 是矢量的，放得下就放大。
 */

/** 宽和高 */
export type Size = { width: number; height: number };

/** 每点一下放大或缩小多少，最小、最大到多少 */
const ZOOM_STEP = 0.25;
const ZOOM_MIN = 0.25;
const ZOOM_MAX = 4;

/** 宽和高都放得下 box 的倍数；enlarge 为假时最多 1（不放大）。还不知道大小的返回 null */
export function fitScale(box: Size | null, item: Size | null, enlarge: boolean): number | null {
  if (!box || !item || item.width <= 0 || item.height <= 0 || box.width <= 0 || box.height <= 0) return null;
  const fit = Math.min(box.width / item.width, box.height / item.height);
  return enlarge ? fit : Math.min(fit, 1);
}

/**
 * 从现在的倍数放大（direction 1）或缩小（-1）一档：落到 25% 的整数倍上（适合窗口时是 37% 这种零头，先对齐），
 * 不超出最小、最大。
 */
export function zoomStep(scale: number, direction: 1 | -1) {
  const steps = scale / ZOOM_STEP;
  // 浮点误差：已经在整数倍上的（0.75 / 0.25 算出 2.9999…）当整数倍
  const near = Math.abs(steps - Math.round(steps)) < 1e-6 ? Math.round(steps) : steps;
  const next = (direction > 0 ? Math.floor(near) + 1 : Math.ceil(near) - 1) * ZOOM_STEP;
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, next));
}

/** 能不能再放大、再缩小 */
export const canZoom = (scale: number | null, direction: 1 | -1) =>
  scale !== null && (direction > 0 ? scale < ZOOM_MAX : scale > ZOOM_MIN);

/**
 * 预览区的缩放状态。boxRef 挂在预览区上，量它放内容的那块有多大（去掉内边距）；setItem 填正在看的图片或 PDF 这一页的原始大小
 * （页面知道后再填）。resetKey 是正在看哪一份：换了附件，缩放和原始大小都只认这一份的，回到适合窗口。
 */
export function usePreviewZoom(resetKey: unknown, enlarge: boolean) {
  const [zoom, setZoom] = useState<{ key: unknown; value: number }>(),
    [item, setItemOf] = useState<{ key: unknown; size: Size }>(),
    [box, setBox] = useState<Size | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = boxRef.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) =>
      setBox({ width: entry.contentRect.width, height: entry.contentRect.height }),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const chosen = zoom && zoom.key === resetKey ? zoom.value : null,
    size = item && item.key === resetKey ? item.size : null,
    scale = chosen ?? fitScale(box, size, enlarge);
  return {
    boxRef,
    /** 现在按多少倍显示；还不知道大小时是 null */
    scale,
    /** 正在看的这一份原始多大；还没填时是 null */
    size,
    fitted: chosen === null,
    setItem: (size: Size) => setItemOf({ key: resetKey, size }),
    fit: () => setZoom(undefined),
    zoomBy: (direction: 1 | -1) => {
      if (scale !== null) setZoom({ key: resetKey, value: zoomStep(scale, direction) });
    },
  };
}
