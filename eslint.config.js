// ESLint：函数复杂度、任意类型和强行断言、抓真错、废弃写法、出错后不处理、危险正则、前端组件依赖。全部 error。
// eslint-suppressions.json 是空的，不许往里登记：新写和改到的代码一处都不许报。
// 函数复杂度另由 npm run lint:ratchet 再守一道（scripts/complexity-ratchet.mjs，基线 0 项）。
// 带类型的规则跨文件看类型，不能用 --cache（别的文件改了类型，缓存会给出过期结果）：npm run lint 每次全跑。
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import regexp from 'eslint-plugin-regexp';
import { localRules } from './scripts/eslint-local-rules.mjs';

const lines = { skipBlankLines: true, skipComments: true };
/** 从 modules/core/web 引这几个名字（按路径认：../../core/web/index、../../modules/core/web/event-stream.js 这类） */
const uiImport = (importNames) => ({
  regex: '(^|/)core/web(/[a-z-]+)?([.]js)?$',
  importNames,
  message:
    '这个函数把读到的数据直接当成调用方写的类型、一点不校验，回答和类型对不上时错会往下传：只许 modules/core/web' +
    '（和 eslint.config.js 单列的几份）用。别处读回答走本模块 *-api.ts 里用 call() 建的函数' +
    '（见 docs/架构/服务端写法.md“接口表”、docs/架构/代码检查.md“代码检查”）。',
});
const bareCustom = {
  selector: "CallExpression[callee.object.name='z'][callee.property.name='custom'][arguments.length=0]",
  message:
    'z.custom() 不带校验函数什么都不查，等于强行断言，数据不对也照样放行：传校验函数 z.custom<T>((v) => …)，' +
    '或用 z.object 这类把结构写出来（见 docs/架构/代码检查.md“代码检查”的 zod 那条）。',
};
const requiredUnknown = {
  selector: "Property > CallExpression.value[callee.object.name='z'][callee.property.name=/^(unknown|any)$/]",
  message:
    'zod 4 里值是 z.unknown()、z.any() 的键是必填的，数据缺这个键整份校验就失败：可以没有的写 z.unknown().optional()，' +
    '一定有的换成具体结构（见 docs/架构/代码检查.md“代码检查”的 zod 那条）。',
};

/** 脚本里用到的 Node 全局名 */
const nodeGlobals = [
  'process', 'console', 'Buffer', 'URL', 'URLSearchParams', 'fetch', 'crypto', 'setTimeout', 'clearTimeout',
  'structuredClone', 'TextDecoder', 'Blob', 'AbortSignal',
];
/** 浏览器流程脚本 page.evaluate 回调里用到的浏览器全局名 */
const pageGlobals = [
  'window', 'document', 'location', 'navigator', 'localStorage', 'sessionStorage', 'getComputedStyle',
  'innerWidth', 'innerHeight', 'scrollX', 'scrollY', 'Event', 'CustomEvent', 'KeyboardEvent', 'MessageEvent',
  'MessageChannel', 'MutationObserver', 'CSSStyleRule',
];

export default [
  { ignores: ['dist/**', '**/node_modules/**'] },
  {
    files: ['{server,shared,src,scripts,tests,modules}/**/*.{ts,tsx,mts,js,mjs}'],
    languageOptions: { parser: tseslint.parser },
    plugins: { '@typescript-eslint': tseslint.plugin, regexp, 'react-hooks': reactHooks, local: { rules: localRules } },
    // 不认代码里的 eslint-disable 注释：豁免只记在豁免文件一处
    linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: 'off' },
    rules: {
      // 函数复杂度：函数 80 行（空行和注释不算）、嵌套 4 层、参数 5 个、圈复杂度 20
      'max-lines-per-function': ['error', { max: 80, ...lines }],
      'max-depth': ['error', 4],
      'max-params': ['error', 5],
      complexity: ['error', 20],
      'no-empty': 'error',
      'no-warning-comments': ['error', { terms: ['todo', 'fixme', 'hack'], location: 'start' }],
      'regexp/no-super-linear-backtracking': 'error',
    },
  },
  // React 组件大半是 JSX 结构（渲染部分），行数另算
  { files: ['src/**/*.tsx', 'modules/*/web/**/*.tsx'], rules: { 'max-lines-per-function': ['error', { max: 150, ...lines }] } },
  {
    files: ['src/**/*.{ts,tsx}', 'modules/*/web/**/*.{ts,tsx}'],
    rules: { 'react-hooks/rules-of-hooks': 'error', 'react-hooks/exhaustive-deps': 'error' },
  },
  {
    // 带类型信息：tsconfig.json 管到的文件（.mjs 不在类型检查里，只查上面那些）
    files: ['{server,shared,src,scripts,tests,modules}/**/*.{ts,tsx,mts}'],
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    rules: {
      // 任意类型和强行断言
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unsafe-assignment': 'error',
      '@typescript-eslint/no-unsafe-member-access': 'error',
      '@typescript-eslint/no-unsafe-call': 'error',
      '@typescript-eslint/no-unsafe-argument': 'error',
      '@typescript-eslint/no-unsafe-return': 'error',
      '@typescript-eslint/no-unsafe-type-assertion': 'error',
      '@typescript-eslint/consistent-type-assertions': ['error', { assertionStyle: 'as', objectLiteralTypeAssertions: 'never' }],
      '@typescript-eslint/no-unnecessary-type-assertion': 'error',
      '@typescript-eslint/use-unknown-in-catch-callback-variable': 'error',
      '@typescript-eslint/no-non-null-assertion': 'error',
      // 抓真错。node:test 的 test()、describe() 返回的 Promise 由测试框架自己等，不算没等待
      '@typescript-eslint/no-floating-promises': [
        'error',
        { allowForKnownSafeCalls: [{ from: 'package', package: 'node:test', name: ['test', 'it', 'describe', 'suite', 'before', 'after', 'beforeEach', 'afterEach'] }] },
      ],
      // JSX 属性里传异步函数（onClick={async () => …}）是 React 的常规写法
      '@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: { attributes: false } }],
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      '@typescript-eslint/only-throw-error': 'error',
      '@typescript-eslint/prefer-promise-reject-errors': 'error',
      '@typescript-eslint/await-thenable': 'error',
      '@typescript-eslint/no-deprecated': 'error',
    },
  },
  {
    // 写死的数字（docs/架构/代码检查.md“代码检查”）：只查服务端和共用代码。0、1、2、100、1000、-1 和数组下标、默认值一眼就懂，放过；
    // HTTP 状态码按位置放过（scripts/eslint-local-rules.mjs）。typescript-eslint 的版本另外放过枚举、字面量类型、只读属性、类型下标
    files: ['{server,shared}/**/*.{ts,mts}', 'modules/*/{server,shared,schema}/**/*.{ts,mts}'],
    rules: {
      'local/no-magic-numbers': [
        'error',
        {
          ignore: [0, 1, 2, 100, 1000, -1, '0n', '10n'],
          ignoreArrayIndexes: true,
          ignoreDefaultValues: true,
          enforceConst: true,
          ignoreEnums: true,
          ignoreNumericLiteralTypes: true,
          ignoreReadonlyClassProperties: true,
          ignoreTypeIndexes: true,
        },
      ],
    },
  },
  {
    // 前端发请求、读回答的函数只许在各模块的 *-api.ts 和 modules/core/web 里用（上传也一样：在 *-api.ts 里用 call() 建的 upload）
    files: ['src/**/*.{ts,tsx}', 'modules/*/web/**/*.{ts,tsx}'],
    ignores: ['modules/core/web/**', 'src/**/*-api.ts', 'modules/*/web/**/*-api.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '(^|/)core/web(/(index|http|app-api|call))?$',
              importNames: ['call', 'request', 'throwIfFailed', 'authorizedRequest', 'tokenRequest', 'retryWhenBusy'],
              message:
                '页面和组件不直接发请求：地址、页面凭证、403 换凭证重发都收在 *-api.ts，一个写地址只由一个函数发。' +
                '请求写进本模块的 *-api.ts（用 call() 建函数），页面调那里的函数；上传也一样（call() 建的 upload）' +
                '（见 docs/架构/前端约定.md“请求和取数”）。',
            },
          ],
        },
      ],
    },
  },
  {
    // 把读到的 unknown 当成调用方指定类型的函数：trustedReply 只许 modules/core/web 自己用；responseData、readEventStream 另外只许下面一块的两份文件用。
    // 别处读回答走接口表的 call()；下面单列的调用点用 AI 页面凭证或读事件流，忽略的三份测试直接验证这些读取函数。
    files: ['{server,shared,src,scripts,tests,modules}/**/*.{ts,tsx,mts,js,mjs}'],
    ignores: [
      'modules/core/web/**',
      'tests/assistant/assistant-page-reads-server.test.ts',
      'modules/core/tests/stream-reply.test.ts',
      'tests/app/frontend-request.test.ts',
    ],
    rules: { 'no-restricted-imports': ['error', { patterns: [uiImport(['trustedReply', 'responseData', 'readEventStream'])] }] },
  },
  {
    files: ['modules/import/web/workspace-api.ts', 'modules/assistant/web/useAssistantChat.ts'],
    rules: { 'no-restricted-imports': ['error', { patterns: [uiImport(['trustedReply'])] }] },
  },
  {
    // 公共件已经管的出错和“正在读取”提示、列表行点开、菜单项、列表工具栏、pdf.js 只在 modules/core/web 写
    // （scripts/eslint-local-rules.mjs 的 use-ui-kit，docs/界面/公共件.md）
    files: ['src/**/*.{ts,tsx}', 'modules/*/web/**/*.{ts,tsx}'],
    ignores: ['modules/core/web/**'],
    rules: { 'local/use-ui-kit': 'error' },
  },
  // 登录页（登录卡片、改密码表单）登录前就显示，用 login.css 自己那套版式里的 form-alert，有意保留
  { files: ['src/LoginCard.tsx', 'src/ChangePasswordForm.tsx'], rules: { 'local/use-ui-kit': ['error', { allow: ['form-alert'] }] } },
  // 不带校验函数的 z.custom<…>() 什么都不查，等于强行断言：全项目禁用，测试也禁
  { files: ['{server,shared,src,scripts,tests,modules}/**/*.{ts,tsx,mts,js,mjs}'], rules: { 'no-restricted-syntax': ['error', bareCustom] } },
  // zod 4 里值直接是 z.unknown()、z.any() 的键是必填的，按结构读服务端数据时一缺就报错：要写 .optional()
  {
    files: ['{server,shared,src}/**/*.{ts,tsx,mts,js,mjs}', 'modules/*/{server,shared,web,schema}/**/*.{ts,tsx,mts,js,mjs}'],
    rules: { 'no-restricted-syntax': ['error', bareCustom, requiredUnknown] },
  },
  {
    // 助手发给模型的工具参数结构：加 .optional() 会把字段从 required 里去掉，改变模型看到的参数，这里不查
    files: ['modules/assistant/server/tools/**'],
    rules: { 'no-restricted-syntax': ['error', bareCustom] },
  },
  {
    // 服务端读库只走基础模块的 one、many、exists、count（在那里按结构校验），不直接 prepare(…).get/all/iterate；写库的 .run() 不管。
    // 按类型认语句对象（scripts/eslint-local-rules.mjs），先存进变量再读的也拦
    files: ['server/**/*.{ts,mts}', 'modules/*/{server,schema}/**/*.{ts,mts}'],
    ignores: ['modules/core/server/storage/sqlite/sql.ts', 'modules/core/schema/**'],
    rules: {
      'local/no-direct-db-read': 'error',
    },
  },
  {
    // SQL 里不写死单据状态、种类和 flow_ 记录种类（scripts/eslint-local-rules.mjs）：单据流转自己、基础的建表不查，
    // 财务不查（财务表的状态和单据状态同名）；财务取数（modules/finance-facts）不在放过之列，照查
    files: ['server/**/*.{ts,mts}', 'modules/*/{server,schema}/**/*.{ts,mts}'],
    ignores: ['modules/flow/{server,schema}/**', 'modules/core/schema/**', 'modules/finance/{server,schema}/**'],
    rules: { 'local/no-flow-literals': 'error' },
  },
  {
    // 脚本（.mjs 不在类型检查里）用了没引进来的名字要报：全局名只认下面两份手写名单，名单只放真用到的。
    // 报的是真漏引用就修脚本，不往名单里塞
    files: ['scripts/**/*.mjs'],
    languageOptions: { globals: Object.fromEntries([...nodeGlobals, ...pageGlobals].map((name) => [name, 'readonly'])) },
    rules: { 'no-undef': 'error' },
  },
  {
    // 财务从业务拿数据的只读窗口：只用基础模块的 one、many、exists、count 读，能写库的入口一个都不碰（SQL 里的写由 tests/checks/module-table-owners.test.ts 查）
    files: ['modules/finance-facts/server/**/*.ts'],
    rules: {
      'no-restricted-properties': [
        'error',
        ...['prepare', 'exec', 'run', 'transaction'].map((property) => ({
          property,
          message:
            '只读窗口不写库，也不自己拼语句读：prepare、exec、run、transaction 能绕过按结构校验、还能改业务数据。' +
            '读库用基础模块的 one、many、exists、count；要写的事归业务模块自己' +
            '（见 docs/功能/财务取数和补扫.md、docs/架构/服务端写法.md“读库”）。',
        })),
      ],
    },
  },
];

