import { splitApiKey, type ApiKey, type ApiParamName, type ApiQuery, type ApiTable } from '../shared/index';
import { readEventStream } from './event-stream';
import { authorizedRequest, responseData, tokenRequest } from './http';

/*
 * 按接口表发请求（表的写法见 modules/core/shared/api-table.ts）。只在各模块的 *-api.ts 里用：
 *   const records = call<RecordsApi>();
 *   export const readCustomer = (id: number) => records('GET /customers/:id', { params: { id } });
 * 路径参数、query、body 按表检查，返回值按表有类型。读和写都带页面凭证，都经 http.ts 的 authorizedRequest：
 * 本地没登录直接说 signedOutMessage（modules/core/shared/accounts.ts）、不发；403 时换新凭证重发一次；出错说中文、401 回登录。
 * 不做运行时校验：服务端和前端同版本发布，返回值由服务端的类型检查保证。
 * 边算边推进度的（AI 导入的识别）也按表发：call({ aiToken, events }) 收到事件流就逐条交给 events.onEvent，
 * 表里的 response 是最后 result 事件的内容；凭证、出错（失败仍回 JSON）、停止信号和普通的一样。
 */

type Part<Name extends string, T> = undefined extends T ? { [P in Name]?: T } : { [P in Name]: T };
type Own<E, Name extends string> = Name extends keyof E ? Part<Name, E[Name]> : { [P in Name]?: undefined };
type ParamsOf<K> = [ApiParamName<K>] extends [never]
  ? { params?: undefined }
  : { params: { readonly [N in ApiParamName<K>]: string | number } };
/** 一次请求要给的：路径参数、查询参数、正文 */
type CallInput<E, K> = ParamsOf<K> & Own<E, 'query'> & Own<E, 'body'>;
/** 什么都不用给的接口可以不写第二个参数 */
type CallArgs<E, K> = Partial<CallInput<E, K>> extends CallInput<E, K> ? [input?: CallInput<E, K>] : [input: CallInput<E, K>];

type Caller<A extends ApiTable> = <K extends keyof A & ApiKey>(key: K, ...input: CallArgs<A[K], K>) => Promise<A[K]['response']>;
type Sent = { params?: { readonly [name: string]: string | number }; query?: ApiQuery; body?: unknown };
/** 读事件流（服务端写法在 modules/core/server/http/stream.ts）：每条事件交给 onEvent；没收到 result 就断了说 interrupted */
type EventStream = { onEvent: (event: string, data: unknown) => void; interrupted: string };
/** 带 AI 页面凭证发：凭证（读时不带）、服务端没给说明时的那句话、可选的停止信号（超时、关窗）、回答是事件流时怎么读 */
type AiTokenOptions = { aiToken: string; failure: string; signal?: AbortSignal; events?: EventStream };

export function call<A extends ApiTable>(options?: AiTokenOptions): Caller<A> {
  return options ? (key, ...[input]) => sendWithAiToken(key, input, options) : send;
}

/** 键里的地址填上路径参数，接上查询参数（键里写死的在前） */
function urlOf(path: string, input: Sent) {
  const [base, fixed] = path.split('?');
  const filled = base.replace(/:(\w+)/g, (_, name: string) => {
    const value = input.params?.[name];
    if (value === undefined) throw new Error('缺少路径参数 ' + name + '：' + path);
    return encodeURIComponent(String(value));
  });
  const query = new URLSearchParams(fixed);
  if (input.query)
    for (const [name, value] of Object.entries(input.query)) if (value !== undefined) query.set(name, String(value));
  // 不用 URLSearchParams.size：Safari 16、Chrome 107 没有它（在构建目标里），会把查询参数整段丢掉
  const text = query.toString();
  return filled + (text ? '?' + text : '');
}

/** 读接口不带正文（authorizedRequest 按“有没有正文”定 GET）；写接口的正文由接口表保证有 */
function send<R>(key: string, input: Sent = {}): Promise<R> {
  const { method, path } = splitApiKey(key);
  return authorizedRequest<R>(urlOf(path, input), method === 'GET' ? undefined : input.body, method);
}

/**
 * AI 页面（AI 设置、提示词、AI 导入工作区）的写入使用页面返回的凭证，读取不缓存、不带凭证。
 * 给了 events 且服务端回的是事件流（成功才推流），按事件流读到 result；别的都按 JSON 读，失败统一由 responseData 报。
 */
async function sendWithAiToken<R>(key: string, input: Sent = {}, { aiToken, failure, signal, events }: AiTokenOptions): Promise<R> {
  const { method, path } = splitApiKey(key);
  const response = await tokenRequest('/api' + urlOf(path, input), aiToken, method === 'GET' ? undefined : input.body, signal);
  if (events && response.ok && response.headers.get('content-type')?.includes('text/event-stream'))
    return readEventStream<R>(response, events.onEvent, events.interrupted);
  return responseData<R>(response, failure);
}
