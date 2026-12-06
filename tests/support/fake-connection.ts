// 假连接：服务端边办边写的测试用（基础的事件流 modules/core/tests/stream-reply.test.ts、助手朗读的字节流
// modules/assistant/tests/speech-pipe-bytes.test.ts），记下写出的每一段、响应头和设的超时，不碰网络。
import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';

/** 假请求：只记下设的超时 */
class FakeRequest extends IncomingMessage {
  readonly timeouts: number[];
  constructor(timeouts: number[]) {
    super(new Socket());
    this.timeouts = timeouts;
  }
  override setTimeout(ms: number) {
    this.timeouts.push(ms);
    return this;
  }
}

/** 假响应：记下写出的每一段和响应头，不碰网络；write 返回 full() 的反面，模拟写缓冲满了 */
class FakeResponse extends ServerResponse {
  override destroyed = false;
  override writableEnded = false;
  override headersSent = false;
  readonly out: (string | number[])[] = [];
  readonly headers: Record<string, string> = {};
  readonly full: () => boolean;
  readonly timeouts: number[];
  constructor(req: FakeRequest, full: () => boolean) {
    super(req);
    this.full = full;
    this.timeouts = req.timeouts;
  }
  override setHeader(name: string, value: number | string | readonly string[]) {
    this.headers[name.toLowerCase()] = String(value);
    return this;
  }
  override flushHeaders() {
    this.headersSent = true;
  }
  override setTimeout(ms: number) {
    this.timeouts.push(ms);
    return this;
  }
  override write(chunk: string | Uint8Array, done?: BufferEncoding | ((error?: Error | null) => void)) {
    this.headersSent = true;
    this.out.push(typeof chunk === 'string' ? chunk : [...chunk]);
    if (typeof done === 'function') done(null);
    return !this.full();
  }
  override end() {
    this.writableEnded = true;
    return this;
  }
  override destroy() {
    this.destroyed = true;
    this.emit('close');
    return this;
  }
}

/** 假连接：请求和响应共用一份超时记录 */
export function connection(full = () => false) {
  const timeouts: number[] = [];
  const req = new FakeRequest(timeouts);
  const res = new FakeResponse(req, full);
  return { req, res, out: res.out, headers: res.headers, timeouts };
}
