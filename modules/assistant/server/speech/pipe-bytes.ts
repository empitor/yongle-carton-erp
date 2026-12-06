import type { ServerResponse } from 'node:http';

/*
 * 朗读的音频边收边写给浏览器（service.ts 的 readAloud 用）。事件流（助手回复、识别进度）的写法在基础的
 * modules/core/server/http/stream.ts。
 */

/** 等写缓冲腾出来，或者连接断了、被取消了 */
const drained = (res: ServerResponse, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const done = () => {
      res.off('drain', done);
      res.off('close', done);
      signal.removeEventListener('abort', done);
      resolve();
    };
    res.on('drain', done);
    res.on('close', done);
    signal.addEventListener('abort', done);
  });

/**
 * 把上游的字节流边收边写给浏览器（朗读的音频）。第一块到了才发响应头（headers）：之前出错原样抛出，
 * 由出错处理回中文说明；写缓冲满了等它腾出来；signal 取消了（浏览器断开、被顶掉）就停读上游、断开连接；
 * 已经开始写以后上游出错，先让写出的那块送到再断开，浏览器才分得清“读了一半断了”。
 */
export async function pipeBytes(
  res: ServerResponse,
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
  headers: Record<string, string>,
): Promise<void> {
  const begin = () => {
    res.statusCode = 200;
    for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
  };
  const reader = body.getReader();
  // 最近一块写到连接上了没有
  let written: Promise<void> = Promise.resolve();
  // 取消时正在等的那次读取立刻结束
  const stopReading = () => void reader.cancel().catch(() => {});
  signal.addEventListener('abort', stopReading);
  try {
    for (;;) {
      if (signal.aborted) throw new Error('cancelled');
      const { done, value } = await reader.read();
      if (signal.aborted) throw new Error('cancelled');
      if (done) break;
      if (!res.headersSent) begin();
      let flushed!: () => void;
      written = new Promise((resolve) => (flushed = resolve));
      if (!res.write(value, () => flushed())) await drained(res, signal);
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    if (!res.headersSent && !signal.aborted) throw error;
    if (!signal.aborted) await written;
    res.destroy();
    return;
  } finally {
    signal.removeEventListener('abort', stopReading);
  }
  if (!res.headersSent) begin();
  res.end();
}
