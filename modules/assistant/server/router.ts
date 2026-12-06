// 助手的地址（挂在 /api/assistant 下）：先统一核对登录和页面凭证，再分三处按接口表（modules/assistant/shared/assistant-api.ts）注册——
// 收发 JSON 的在 api-router.ts、preview-router.ts、memory-router.ts；
// 这里注册不是 JSON 来回的 5 个：语音识别的录音、上传附件的原始字节（on.upload），朗读的音频流、下载附件原件（on.file），一轮回复的事件流（on.stream）。
import { Router } from 'express';
import { z } from 'zod';
import type { RequestAuth } from '../../core/server/index.js';
import type { AssistantManager } from './manager.js';
import { AppError, openEventStream, route } from '../../core/server/index.js';
import { AI_HTTP_TIMEOUT_MS } from '../../ai/shared/index.js';
import type { AssistantApi } from '../shared/index.js';
import { readAloud, transcribePcm } from './speech/service.js';
import { messageForSpeech } from './speech-text.js';
import { memoryRouter } from './memory-router.js';
import { previewRoutes } from './preview-router.js';
import { ASSISTANT_MOUNT, jsonRoutes } from './api-router.js';
import { field } from './chat/result-fields.js';

/** 一轮回复的事件流最长开多久：AI 接口超时的这么多倍 */
const STREAM_TIMEOUTS = 4;
/** 朗读、语音识别带的编号最长多少字 */
const SPEECH_ID_CHARS = 100;
const speakBody = z.strictObject({
  threadId: z.string().min(1).max(SPEECH_ID_CHARS),
  messageId: z.string().min(1).max(SPEECH_ID_CHARS),
});

type On = ReturnType<typeof route<AssistantApi>>;

/** 语音输入和朗读（都交给 DeepSeek，密钥只在服务端）：录音进、音频流出，不是 JSON */
function speechRoutes(on: On, manager: AssistantManager, auth: RequestAuth) {
  // 语音识别：录音在内存里包成 WAV 发给 DeepSeek 识别，不落盘；浏览器断开就取消上游。
  on.upload(
    'POST /assistant/transcribe',
    async ({ bytes, req, connection }) => {
      const owner = auth.signedIn(req);
      if (!Buffer.isBuffer(bytes) || !bytes.length) throw new AppError('请通过语音识别入口提交 16kHz 单声道音频。', 415, 'speech');
      const upstream = new AbortController();
      const release = connection.onLost(() => upstream.abort());
      try {
        const result = await transcribePcm(manager.settings, bytes, owner.id, upstream.signal);
        // 浏览器已经断开的不再核对，注册函数也不写回答
        if (!connection.closed() && auth.actor(req)?.id !== owner.id)
          throw new AppError('登录状态已变化，已丢弃本次语音结果。', 403, 'speech');
        return result;
      } finally {
        release();
      }
    },
    { limit: '3mb' },
  );
  // 朗读：按消息编号由服务端取文字（只读自己会话里助手的回复），DeepSeek 合成的音频边收边转给浏览器
  on.file('POST /assistant/speak', async ({ body, req, res }) => {
    const owner = auth.signedIn(req);
    const v = speakBody.parse(body);
    await readAloud(manager.settings, messageForSpeech(manager.store.db, v.threadId, v.messageId, owner.id), owner.id, res);
  });
}

/** 附件：上传原始字节、下载原件 */
function attachmentFileRoutes(on: On, manager: AssistantManager, auth: RequestAuth) {
  on.upload(
    'POST /assistant/threads/:id/attachments',
    async ({ param, bytes, req, connection }) => {
      if (manager.isBusy(param('id'))) throw new AppError('请先等待或停止当前AI回复，再上传附件。', 409);
      let name: string;
      try {
        name = decodeURIComponent(String(req.headers['x-file-name'] || ''));
      } catch {
        throw new AppError('文件名编码无效。');
      }
      if (!Buffer.isBuffer(bytes)) throw new AppError('请通过附件上传入口提交原始字节。', 415);
      const uploadId = String(req.headers['x-upload-id'] || '');
      return manager.attachments.upload(param('id'), bytes, name, uploadId, auth.actor(req), () =>
        connection.closed() ? null : auth.actor(req),
      );
    },
    { limit: '10mb', status: 201 },
  );
  on.file('GET /assistant/attachments/:id/file', ({ param, req, res }) => {
    const { meta, bytes } = manager.attachments.file(param('id'), auth.actor(req));
    res.set({
      'Content-Type': meta.mime + (meta.kind === 'text' ? '; charset=utf-8' : ''),
      'Content-Disposition': (req.query.download === '1' ? 'attachment' : 'inline') + "; filename*=UTF-8''" + encodeURIComponent(meta.name),
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    });
    res.send(bytes);
  });
}

/** 一次回复用事件流推给页面（写法在 modules/core/server/http/stream.ts）；进度按阶段、正在生成的正文（整段替换）只算最新一条 */
function chatRoute(on: On, manager: AssistantManager, auth: RequestAuth) {
  on.stream('POST /assistant/threads/:id/chat', async ({ param, body, req, res }) => {
    const id = param('id');
    const stream = openEventStream(req, res, {
      timeoutMs: AI_HTTP_TIMEOUT_MS * STREAM_TIMEOUTS,
      onLost: () => {
        if (!auth.actor(req)) return;
        try {
          manager.cancel(id, auth.actor(req));
        } catch {
          /* 无效会话已由主请求安全拒绝。 */
        }
      },
      latest: { progress: (d: unknown) => field(d, 'stage'), draft: () => 'draft' },
    });
    try {
      // 从域名进来时，只能在服务器本机做的操作（一键清空）生成方案时就说明，不出必然失败的卡片
      const proxy = res.locals.proxyIngress !== false;
      stream.end('result', await manager.chat(id, body, auth.actor(req), auth.sessionBinding(req), stream.send, () => auth.actor(req), { proxy }));
    } catch (e) {
      stream.end('error', {
        message: e instanceof AppError ? e.message : '全局助手请求失败，请重新载入历史核实结果后再试。',
      });
    }
  });
}

export function assistantRouter(manager: AssistantManager, auth: RequestAuth) {
  const router = Router();
  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    auth.signedIn(req);
    if (req.method !== 'GET' && req.headers['x-erp-auth-token'] !== auth.csrf) throw new AppError('页面凭证失效，请刷新。', 403);
    next();
  });
  // 助手窗口的“记忆”面板：只动当前账号自己的长期记忆
  router.use('/memory', memoryRouter(manager.registry.memory, auth));
  // 语音输入和朗读都交给 DeepSeek（密钥只在服务端）：没填密钥、密钥读不出来时直接说清楚
  router.use('/transcribe', (_req, _res, next) => {
    if (!manager.speechAvailable()) throw new AppError('语音输入用不了：' + manager.settings.status().message, 503, 'key_required');
    next();
  });
  router.use('/speak', (_req, _res, next) => {
    if (!manager.speechAvailable()) throw new AppError('朗读用不了：' + manager.settings.status().message, 503, 'key_required');
    next();
  });
  jsonRoutes(router, manager, auth);
  const on = route<AssistantApi>(router, ASSISTANT_MOUNT);
  speechRoutes(on, manager, auth);
  attachmentFileRoutes(on, manager, auth);
  chatRoute(on, manager, auth);
  previewRoutes(router, manager, auth);
  return router;
}
