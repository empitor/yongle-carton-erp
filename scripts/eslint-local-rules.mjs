// 项目自己的几条 eslint 规则（现成的规则做不到按位置、按类型判断，所以在现成规则上补一层）。
//
// no-magic-numbers：typescript-eslint 的 no-magic-numbers，只多放过写在 HTTP 状态码位置上的数。
//   res.status(409)、new AppError('…', 404)、financeError('…', 409)、{ status: 503 }、e.upstreamStatus === 404 这类一眼就懂，不起名。
//   现成的规则只能按数值放过，那样 200、500 当长度上限写死时也会漏掉。位置：传给名字带 status 的参数（按类型信息找到被调函数的参数名）、
//   名字带 status 的函数（res.status()、sendStatus()）、属性和比较；中间隔着 ?:、??、||、as 也算（e instanceof AppError ? e.status : 422）。
// no-direct-db-read：服务端不直接 prepare(…).get/all/iterate 读库。按类型认 node:sqlite 的语句对象，
//   所以先存进变量再 .get() 的写法也拦得住（选择器只认得出连着写的）。
// no-flow-literals：SQL 字符串里写死的单据状态、种类和 flow_ 记录种类（no-restricted-syntax 的选择器只能整串比，
//   认不出 SQL 中间的一段，也分不出模板字符串里由常量拼的部分）。范围在 eslint.config.js：服务端除单据流转、
//   基础的建表、财务（财务表的状态同名）；财务取数 finance-facts 照查。
// use-ui-kit：前端（modules/core/web 以外）不手写公共件已经管的出错和“正在读取”提示、列表行点开、菜单项、列表工具栏，
//   不引 pdf.js（docs/界面/公共件.md）。按语法树认：任何字符串里的公共件类名、类名位置（className、*Class 属性、
//   名字带 class 或叫 cn、cx、clsx 的函数）上的出错类名、<Hint tone="danger">、<tr onClick>、role="menuitem"。
//
// 每条报错都写明为什么不行、改成什么、看哪份文档：只说“不许”不说怎么改的报错不收。
import tseslint from 'typescript-eslint';

const base = tseslint.plugin.rules['no-magic-numbers'];
const STATUS = /status/i;
const PASS_THROUGH = new Set(['ConditionalExpression', 'LogicalExpression', 'TSAsExpression', 'TSSatisfiesExpression']);

const nameOf = (n) =>
  n?.type === 'Identifier' ? n.name : n?.type === 'MemberExpression' ? nameOf(n.property) : n?.type === 'Literal' ? String(n.value) : '';

/** 实参对应的形参名（按类型信息解析出被调的那个签名） */
function parameterName(services, call, index) {
  const signature = services.program.getTypeChecker().getResolvedSignature(services.esTreeNodeToTSNodeMap.get(call));
  const params = signature?.getParameters() ?? [];
  return params[Math.min(index, params.length - 1)]?.getName() ?? '';
}

/** 这个数字是不是写在 HTTP 状态码的位置上 */
function atStatusCode(node, services) {
  if (node.type !== 'Literal' || typeof node.value !== 'number' || node.value < 100 || node.value > 599) return false;
  let at = node;
  while (PASS_THROUGH.has(at.parent.type) && at.parent.test !== at) at = at.parent;
  const p = at.parent;
  if ((p.type === 'CallExpression' || p.type === 'NewExpression') && p.arguments.includes(at))
    return STATUS.test(nameOf(p.callee)) || STATUS.test(parameterName(services, p, p.arguments.indexOf(at)));
  if (p.type === 'Property' && p.value === at) return STATUS.test(nameOf(p.key));
  if (p.type === 'BinaryExpression' && /^([!=]==?|[<>]=?)$/.test(p.operator)) return STATUS.test(nameOf(p.left === at ? p.right : p.left));
  return false;
}

const magicNumbers = {
  ...base,
  meta: {
    ...base.meta,
    messages: {
      noMagic:
        '写死的数字 {{raw}}：读的人看不出它是什么，要改时也找不全。起一个说明用途的常量（const 名字 = {{raw}}），' +
        '同一个值只在一处定义、各处引用；HTTP 状态码写在 status 位置上可以直接写（见 docs/架构/代码检查.md“代码检查”）。',
      useConst: '给数字起名要用 const（不用 let、var），免得半路被改掉（见 docs/架构/代码检查.md“代码检查”）。',
    },
  },
  create(context) {
    const services = context.sourceCode.parserServices;
    const report = (d) => atStatusCode(d.node, services) || context.report(d);
    return base.create(Object.create(context, { report: { value: report } }));
  },
};

const READS = new Set(['get', 'all', 'iterate']);
const directDbRead = {
  meta: {
    type: 'problem',
    messages: {
      read:
        '直接 prepare(…).{{method}}() 读出来的行不按结构校验，库里的数据和程序要求的样子对不上时会带着错往下走。' +
        '改用基础模块（modules/core/server/index.ts）的 one、many（传行结构，常用生成的 rows.<表名>）、exists、count；' +
        '写库的 .run() 不管（见 docs/架构/服务端写法.md“读库”）。',
    },
    schema: [],
  },
  create(context) {
    const services = context.sourceCode.parserServices;
    const checker = services.program.getTypeChecker();
    return {
      'CallExpression > MemberExpression.callee'(member) {
        if (member.property.type !== 'Identifier' || !READS.has(member.property.name)) return;
        const type = checker.getTypeAtLocation(services.esTreeNodeToTSNodeMap.get(member.object));
        if (type.getSymbol()?.getName() === 'StatementSync') context.report({ node: member.property, messageId: 'read', data: { method: member.property.name } });
      },
    };
  },
};

// 单据的状态、种类（modules/flow/shared/physical-flow.ts 的 flowStatus、flowKinds）：词表在这里另写一份，
// 规则的样例测试（tests/checks/eslint-flow-literals.test.mjs）逐个拿 shared 的常量比，两边对不上就报红
const FLOW_STATUSES = ['draft', 'confirmed', 'cancelled', 'reversed'];
const FLOW_KINDS = ['arrival', 'task', 'production', 'delivery'];
const quotedWord = (words) => `'(?:${words.join('|')})'`;
/** SQL 里比单据状态、种类写死的值：status='draft'、f.status IN ('confirmed','reversed')、kind='task'，和带引号的 'flow_…' */
const SQL_LITERALS = [
  new RegExp(String.raw`\bstatus\s*(?:=|!=|<>)\s*` + quotedWord(FLOW_STATUSES), 'i'),
  new RegExp(String.raw`\bstatus\s+(?:NOT\s+)?IN\s*\([^)]*` + quotedWord(FLOW_STATUSES), 'i'),
  new RegExp(String.raw`\bkind\s*(?:=|!=|<>)\s*` + quotedWord(FLOW_KINDS), 'i'),
  new RegExp(String.raw`\bkind\s+(?:NOT\s+)?IN\s*\([^)]*` + quotedWord(FLOW_KINDS), 'i'),
  /'flow_\w*'/,
];
/** 单据的记录种类（归档标记、审计、流水来源）写成字面值：'flow_' 本身和 flow_ 加单据种类、flow_reversal */
const FLOW_ENTITY = new RegExp(`^flow_(?:${[...FLOW_KINDS, 'reversal'].join('|')})?$`);
// 模板字符串里插进来的值换成这个字，status='${flowStatus.draft}' 这种由常量拼的就不算写死
const HOLE = '\u0000';

const flowLiterals = {
  meta: {
    type: 'problem',
    messages: {
      sql:
        'SQL 里写死了单据状态、种类或 flow_ 记录种类：单据流转改了取值，这句会悄悄查不到。' +
        "状态用 flowStatus 拼（status='${flowStatus.draft}'），种类传参数，记录种类写 '${flowEntityPrefix}'||kind " +
        '或用 flowEntity、movementSource（见 docs/架构/服务端写法.md“单据状态、种类的写法”）。',
      entity:
        '单据的记录种类写成了 flow_ 字面值：前缀或种类改名时这里跟不上。改用单据流转模块的 flowEntity(种类)、' +
        'flowEntityPrefix 或 movementSource（见 docs/架构/服务端写法.md“单据状态、种类的写法”）。',
    },
    schema: [],
  },
  create(context) {
    const checkSql = (node, text) => SQL_LITERALS.some((re) => re.test(text)) && context.report({ node, messageId: 'sql' });
    return {
      Literal(node) {
        if (typeof node.value !== 'string') return;
        if (FLOW_ENTITY.test(node.value)) context.report({ node, messageId: 'entity' });
        else checkSql(node, node.value);
      },
      TemplateLiteral(node) {
        checkSql(node, node.quasis.map((q) => q.value.cooked ?? q.value.raw).join(HOLE));
      },
    };
  },
};

const KIT_DOC = '（见 docs/界面/公共件.md）';
/** 公共件的类名：写在哪个字符串里都算手写了这个件（form-message、record-row 连带 -xxx 的子类名） */
const KIT_CLASSES = [
  { name: 'form-message', prefix: true, kit: 'FormMessage' },
  { name: 'form-alert', prefix: true, kit: 'FormMessage' },
  { name: 'record-row', prefix: true, kit: 'DataTable（表头另写的列表用 DataRow）' },
  ...['list-filters', 'list-toolbar', 'list-toolbar-row', 'list-search'].map((name) => ({
    name,
    prefix: false,
    kit: 'ListToolbar（数据管理那样的用 ListToolbarParts 里的 ListToolbarFrame、ListSearch）',
  })),
];
const kitClass = (token) => KIT_CLASSES.find((c) => token === c.name || (c.prefix && token.startsWith(c.name + '-')));
/** 写在类名位置上才算手写出错提示的类名（'error' 别处常是取值，不算） */
const ERROR_CLASSES = new Set(['error', 'form-error', 'operation-error']);
const CLASS_KEY = /class/i;
const CLASS_CALL = /^(?:cn|cx|clsx)$|class/i;
const PDF_JS = /^pdfjs-dist(?:\/|$)/;
const LOADING_WORDS = '正在读取';
const jsxName = (n) => (n?.type === 'JSXIdentifier' ? n.name : n?.type === 'JSXNamespacedName' ? n.name.name : '');
/** 字符串字面量、不带插值的模板字符串和 JSX 文字的内容；别的节点返回 null */
const textOf = (n) =>
  n.type === 'Literal' && typeof n.value === 'string'
    ? n.value
    : n.type === 'TemplateElement'
      ? (n.value.cooked ?? n.value.raw)
      : n.type === 'JSXText'
        ? n.value
        : null;
/** 属性值、表达式里可能取到的字符串（'x'、a ? 'x' : 'y'、a && 'x'、'x' as T） */
function staticStrings(n) {
  if (!n) return [];
  if (n.type === 'JSXExpressionContainer' || n.type === 'TSAsExpression') return staticStrings(n.expression);
  if (n.type === 'ConditionalExpression') return [...staticStrings(n.consequent), ...staticStrings(n.alternate)];
  if (n.type === 'LogicalExpression') return [...staticStrings(n.left), ...staticStrings(n.right)];
  if (n.type === 'TemplateLiteral') return n.expressions.length ? [] : n.quasis.map(textOf);
  const text = textOf(n);
  return text === null ? [] : [text];
}
/** 值原样往上传的位置：a ? 'x' : 'y' 的两支、a && 'x'、'a ' + 'x'、模板、数组、['x'].join(' ')、(r) => 'x' */
function passesValue(p, at) {
  switch (p.type) {
    case 'ConditionalExpression':
      return p.test !== at;
    case 'BinaryExpression':
      return p.operator === '+';
    case 'MemberExpression':
      return p.object === at;
    case 'CallExpression':
      return p.callee === at;
    case 'ArrowFunctionExpression':
      return p.body === at;
    default:
      return /^(?:LogicalExpression|TemplateLiteral|ArrayExpression|JSXExpressionContainer|TS(?:As|Satisfies|NonNull)Expression)$/.test(p.type);
  }
}
/**
 * 字符串的值是不是当类名用：顺着值往上找到 className 这类 JSX 属性、*Class 属性、拼类名的函数、名字带 class 的变量，
 * 返回那个位置；比较（state === 'error'）、别的函数的参数这类不当类名用的返回 null
 */
function classRoot(node) {
  for (let at = node, p = node.parent; p; at = p, p = p.parent) {
    if (p.type === 'JSXAttribute') return CLASS_KEY.test(jsxName(p.name)) ? p : null;
    if (p.type === 'Property') return p.value === at && CLASS_KEY.test(nameOf(p.key)) ? p : null;
    if (p.type === 'VariableDeclarator') return p.init === at && CLASS_KEY.test(nameOf(p.id)) ? p : null;
    if (p.type === 'CallExpression' && p.arguments.includes(at)) return CLASS_CALL.test(nameOf(p.callee)) ? p : null;
    if (!passesValue(p, at)) return null;
  }
  return null;
}

const uiKit = {
  meta: {
    type: 'problem',
    messages: {
      kitClass:
        '“{{name}}”是公共件 {{kit}} 的样式：手写一份，样子、读屏和交互会和别处走散，公共件改了这里也跟不上。' +
        '改用 modules/core/web 的 {{kit}}' + KIT_DOC + '。',
      errorClass:
        '类名“{{name}}”是手写的出错提示：红条的样子、读屏立即念、关闭按钮都由 FormMessage 统一管。' +
        '改用 modules/core/web 的 <FormMessage>（给了 close 带关闭，给了 action 右边放按钮）' + KIT_DOC + '。',
      dangerHint:
        'record-hint 加 tone-danger 是手写的红色提示条：出错改用 <FormMessage>，只是说明和提醒用 <Hint tone="info|warning">' + KIT_DOC + '。',
      hintDanger:
        'Hint 只做说明和提醒（tone 只有 info、warning），拿它当出错提示读屏不会立刻念：出错改用 <FormMessage>' + KIT_DOC + '。',
      loading:
        '“正在读取”是公共件的固定说法：改用 <Loading what="读什么" />，嵌在别的件里用 loadingText()' +
        '（modules/core/web/Message.tsx，见 docs/界面/公共件.md）。',
      rowClick:
        '<tr> 上手写 {{event}}：键盘打开、读屏、“点在行里的按钮和链接不算点行”都得再写一遍。' +
        '改用 DataTable 的 onRow，表头另写的列表用 DataRow 画行（modules/core/web/DataTable.tsx，见 docs/界面/公共件.md）。',
      menuItem:
        'role="{{role}}" 是手写的菜单项，上下键移动、选完关菜单都得自己再写：“更多”里自己拼的项用 modules/core/web 的 MenuItem，' +
        '页头、详情、勾选条的动作交给 PageHeading、ActionBar、SelectionBar' + KIT_DOC + '。',
      pdf:
        'pdf.js 体积大、要配后台线程，只在 modules/core/web/pdf.ts 引一次、点了才加载（只引类型也算）：' +
        '改用那里的 openPdf、drawPdfPage' + KIT_DOC + '。',
    },
    schema: [
      {
        type: 'object',
        properties: { allow: { type: 'array', items: { enum: KIT_CLASSES.map((c) => c.name) } } },
        additionalProperties: false,
      },
    ],
  },
  create(context) {
    const allow = new Set(context.options[0]?.allow ?? []);
    const source = context.sourceCode;
    const checkText = (node) => {
      const text = textOf(node);
      if (text === null) return;
      if (PDF_JS.test(text.trim())) context.report({ node, messageId: 'pdf' });
      if (text.includes(LOADING_WORDS)) context.report({ node, messageId: 'loading' });
      if (node.type === 'JSXText') return;
      const tokens = text.split(/\s+/).filter(Boolean);
      for (const token of tokens) {
        const kit = kitClass(token);
        if (kit && !allow.has(kit.name)) context.report({ node, messageId: 'kitClass', data: { name: token, kit: kit.kit } });
      }
      const root = classRoot(node);
      if (!root) return;
      for (const token of tokens.filter((t) => ERROR_CLASSES.has(t))) context.report({ node, messageId: 'errorClass', data: { name: token } });
      if (tokens.includes('tone-danger') && /(?<![\w-])record-hint(?![\w-])/.test(source.getText(root)))
        context.report({ node, messageId: 'dangerHint' });
    };
    return {
      Literal: checkText,
      TemplateElement: checkText,
      JSXText: checkText,
      JSXOpeningElement(node) {
        const name = jsxName(node.name);
        for (const attr of node.attributes) {
          if (attr.type !== 'JSXAttribute') continue;
          const prop = jsxName(attr.name);
          if (name === 'Hint' && prop === 'tone' && staticStrings(attr.value).includes('danger'))
            context.report({ node: attr, messageId: 'hintDanger' });
          if (name === 'tr' && (prop === 'onClick' || prop === 'onKeyDown')) context.report({ node: attr, messageId: 'rowClick', data: { event: prop } });
          const role = prop === 'role' && staticStrings(attr.value).find((v) => v.startsWith('menuitem'));
          if (role) context.report({ node: attr, messageId: 'menuItem', data: { role } });
        }
      },
      Property(node) {
        const role = nameOf(node.key) === 'role' && staticStrings(node.value).find((v) => v.startsWith('menuitem'));
        if (role) context.report({ node, messageId: 'menuItem', data: { role } });
      },
    };
  },
};

export const localRules = {
  'no-magic-numbers': magicNumbers,
  'no-direct-db-read': directDbRead,
  'no-flow-literals': flowLiterals,
  'use-ui-kit': uiKit,
};
