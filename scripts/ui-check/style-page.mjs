// 样式比对在页面里跑的三段（style-compare.mjs 用 page.evaluate 带进页面）：取每个元素的计算样式和位置大小、
// 记下哪些样式规则命中过、规则写的属性在层叠里赢过哪些。page.evaluate 只带过去函数本身，所以用到的小函数都写在函数里面，不能引用这个文件里别的东西。
// 和版式有关的计算样式（宽高用元素的位置大小，另记）
// prettier-ignore
export const PROPS = [
  'display', 'position', 'top', 'right', 'bottom', 'left', 'z-index', 'float', 'clear', 'box-sizing', 'margin-top',
  'margin-right', 'margin-bottom', 'margin-left', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width', 'border-top-style',
  'border-right-style', 'border-bottom-style', 'border-left-style', 'border-top-color', 'border-right-color',
  'border-bottom-color', 'border-left-color', 'border-top-left-radius', 'border-top-right-radius',
  'border-bottom-left-radius', 'border-bottom-right-radius', 'min-width', 'max-width', 'min-height', 'max-height',
  'flex-direction', 'flex-wrap', 'flex-grow', 'flex-shrink', 'flex-basis', 'order', 'justify-content', 'justify-items',
  'align-items', 'align-self', 'align-content', 'row-gap', 'column-gap', 'grid-template-columns', 'grid-template-rows',
  'grid-column-start', 'grid-column-end', 'grid-row-start', 'grid-row-end', 'grid-auto-flow', 'overflow-x',
  'overflow-y', 'visibility', 'opacity', 'transform', 'container-type', 'font-family', 'font-size', 'font-weight',
  'font-style', 'line-height', 'letter-spacing', 'font-variant-numeric', 'text-align', 'text-transform',
  'text-decoration-line', 'text-overflow', 'white-space', 'word-break', 'overflow-wrap', 'vertical-align', 'color',
  'background-color', 'background-image', 'box-shadow', 'outline-style', 'outline-width', 'outline-color', 'cursor',
  'list-style-type', 'table-layout', 'border-collapse', 'object-fit', 'filter', 'backdrop-filter', 'fill', 'stroke',
];
// prettier-ignore
export const PSEUDO_PROPS = [
  'content', 'display', 'position', 'top', 'left', 'width', 'height', 'color', 'background-color', 'border-top-width',
  'border-left-width', 'border-bottom-width', 'border-top-color', 'border-left-color', 'font-size', 'transform',
];

export function snapshotInPage({ props, pseudoProps, ignore }) {
  const skip = new Set([
    'SCRIPT',
    'STYLE',
    'LINK',
    'META',
    'HEAD',
    'TITLE',
    'NOSCRIPT',
    'TEMPLATE',
  ]);
  const ignored = new Set(ignore.flatMap((s) => [...document.querySelectorAll(s)]));
  const styles = [],
    index = new Map();
  const intern = (o) => {
    const k = JSON.stringify(o);
    if (!index.has(k)) index.set(k, styles.push(o) - 1);
    return index.get(k);
  };
  const els = [];
  // 这几个函数都在页面里跑（page.evaluate 只带过去这一个函数），所以写在里面
  /** 元素自己的文字（不含子元素），输入框再加上填的值 */
  const ownText = (el) => {
    const own = [...el.childNodes]
      .filter((n) => n.nodeType === 3)
      .map((n) => n.textContent)
      .join('')
      .replace(/\s+/g, ' ')
      .trim();
    let t = own ? (own.length > 30 ? own.slice(0, 30) + '…' : own) : undefined;
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') t = (t || '') + '｜' + String(el.value).slice(0, 30);
    return t;
  };
  const pseudoStyles = (el, rec) => {
    for (const [ps, key] of [
      ['::before', 'b'],
      ['::after', 'a'],
    ]) {
      const pc = getComputedStyle(el, ps);
      if (pc.content && pc.content !== 'none' && pc.content !== 'normal') {
        const o = {};
        for (const p of pseudoProps) o[p] = pc.getPropertyValue(p);
        rec[key] = intern(o);
      }
    }
  };
  const walk = (el, path, skipIt, pinned) => {
    if (skip.has(el.tagName)) return;
    skipIt = skipIt || ignored.has(el);
    const cs = getComputedStyle(el);
    const rec = { p: path, c: el.getAttribute('class') || '' };
    if (skipIt) rec.x = 1;
    const t = ownText(el);
    if (t !== undefined) rec.t = t;
    if (cs.display === 'none') {
      rec.s = intern({ display: 'none' });
      els.push(rec);
      return;
    }
    const r = el.getBoundingClientRect();
    // 固定、粘性定位的元素和它里面的按窗口坐标记，其余按整页坐标记：页面滚动多少都不影响
    pinned = pinned || cs.position === 'fixed' || cs.position === 'sticky';
    const [ox, oy] = pinned ? [0, 0] : [scrollX, scrollY];
    rec.g = [r.x + ox, r.y + oy, r.width, r.height].map((v) => Math.round(v * 2) / 2);
    if (pinned) rec.f = 1;
    const s = {};
    for (const p of props) s[p] = cs.getPropertyValue(p);
    rec.s = intern(s);
    pseudoStyles(el, rec);
    els.push(rec);
    if (el.tagName.toLowerCase() === 'svg') return;
    let i = 0;
    for (const ch of el.children)
      walk(ch, path + '>' + ch.tagName.toLowerCase() + ++i, skipIt, pinned);
  };
  walk(document.documentElement, 'html', false, false);
  return {
    styles,
    els,
    scroll: [document.documentElement.scrollWidth, document.documentElement.scrollHeight],
    view: [scrollX, scrollY],
  };
}

/** 要先 page.evaluate(cascadeHelpersInPage)：拆选择器用它挂在 window.__cascade 上的 splitTop */
export function hitsInPage(known) {
  const { splitTop } = window.__cascade;
  // 状态伪类和伪元素去掉再查：鼠标悬停、聚焦这类只要元素在就算命中
  const strip = (s) =>
    s
      .replace(
        /::?(?:-webkit-[\w-]+|-moz-[\w-]+|before|after|placeholder|selection|marker|backdrop|file-selector-button|first-line|first-letter)(?![\w-])/g,
        '',
      )
      .replace(
        /:(?:hover|focus-visible|focus-within|focus|active|visited|target|popover-open)(?![\w-])/g,
        '',
      );
  const hit = [],
    all = [],
    untestable = [];
  const check = (part, media) => {
    const key = media + '⟫' + part;
    all.push(key);
    if (known[key]) return;
    let sel = strip(part).trim();
    if (!sel || /^[>+~]/.test(sel) || /\(\s*\)/.test(sel)) sel = part;
    try {
      if (document.querySelector(sel)) hit.push(key);
    } catch {
      untestable.push(key);
    }
  };
  const visit = (rules, media) => {
    for (const r of rules) {
      if (r instanceof CSSStyleRule) {
        for (const part of splitTop(r.selectorText)) check(part, media);
      } else if (r.cssRules)
        visit(
          r.cssRules,
          media + r.cssText.slice(0, r.cssText.indexOf('{')).trim().replace(/\s+/g, ' ') + ' / ',
        );
    }
  };
  for (const sheet of document.styleSheets) {
    try {
      visit(sheet.cssRules, '');
    } catch {
      /* 别的来源的样式表读不了，跳过 */
    }
  }
  return { hit, all, untestable };
}

// 下面三段一起用，算规则写的属性在层叠里赢过哪些（按这个顺序各 page.evaluate 一次，前两段把东西挂在 window 上给后面用）：
// cascadeHelpersInPage 装拆选择器、算分量的小函数（hitsInPage 也用它的 splitTop，所以先跑），cascadeRulesInPage 列出这一页当时生效的规则，winsInPage 逐个元素比。

/** 拆选择器列表（括号里的逗号不拆）、选择器的分量 [id, 类和属性和伪类, 标签和伪元素]（:where 不算，:is、:not、:has 取括号里最大的） */
export function cascadeHelpersInPage() {
  const splitTop = (s) => {
    const out = [];
    let depth = 0,
      cur = '';
    for (const ch of s) {
      if (ch === '(' || ch === '[') depth++;
      if (ch === ')' || ch === ']') depth--;
      if (ch === ',' && depth === 0) {
        out.push(cur.trim());
        cur = '';
      } else cur += ch;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  };
  const cmp = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
  const max = (list) => list.map(specificity).reduce((a, b) => (cmp(a, b) >= 0 ? a : b));
  const ELEMENT_PSEUDO = /::[\w-]+|:(?:before|after|first-line|first-letter)(?![\w-])/g;
  function specificity(sel) {
    const s = [0, 0, 0];
    const add = (t) => t.forEach((v, i) => (s[i] += v));
    let rest = '';
    for (let i = 0; i < sel.length; i++) {
      const fn = /^:(is|not|has|where|nth-child|nth-last-child)\(/.exec(sel.slice(i));
      if (!fn) {
        rest += sel[i];
        continue;
      }
      let depth = 0,
        j = i + fn[0].length - 1;
      for (; j < sel.length && !(sel[j] === ')' && --depth === 0); j++) if (sel[j] === '(') depth++;
      const inner = sel.slice(i + fn[0].length, j);
      const of = fn[1].startsWith('nth') ? /\bof\s(.+)$/.exec(inner) : null;
      if (fn[1].startsWith('nth')) add([0, 1, 0]);
      if (fn[1].startsWith('nth') ? of : fn[1] !== 'where') add(max(splitTop(of ? of[1] : inner)));
      rest += ' ';
      i = j;
    }
    const t = rest.replace(/\[[^\]]*\]/g, () => (s[1]++, ' ')).replace(/"[^"]*"|'[^']*'/g, ' ');
    s[0] += (t.match(/#[\w-]+/g) || []).length;
    s[1] += (t.match(/\.[\w-]+/g) || []).length;
    s[2] += (t.match(ELEMENT_PSEUDO) || []).length;
    s[1] += (t.replace(ELEMENT_PSEUDO, ' ').match(/:[\w-]+/g) || []).length;
    s[2] += (t.replace(/[#.:][\w-]+/g, ' ').match(/(^|[\s>+~])[a-zA-Z][\w-]*/g) || []).length;
    return s;
  }
  window.__cascade = { splitTop, specificity, cmp };
}

/**
 * 这一页当时生效的样式规则（不在生效的 @media 里的不算），按选择器分开，挂到 window.__cascade.rules：
 * { key（同 hitsInPage 的键，同一个键出现几次的后面加 #2、#3）, part, props: [属性, 带 !important], order 先后, spec 分量, uncertain 生效不生效这里定不了 }
 */
export function cascadeRulesInPage() {
  const { splitTop, specificity } = window.__cascade;
  const rules = [];
  const seen = new Map();
  let order = 0;
  const visit = (list, media, uncertain, active) => {
    for (const r of list) {
      if (r instanceof CSSStyleRule) {
        order++;
        const props = [...r.style].map((p) => [p, r.style.getPropertyPriority(p) === 'important']);
        for (const part of splitTop(r.selectorText)) {
          const n = (seen.get(media + '⟫' + part) || 0) + 1;
          seen.set(media + '⟫' + part, n);
          const key = media + '⟫' + part + (n > 1 ? '#' + n : '');
          if (active) rules.push({ key, part, props, order, spec: specificity(part), uncertain });
        }
      } else if (r.cssRules) {
        const head = r.cssText.slice(0, r.cssText.indexOf('{')).trim().replace(/\s+/g, ' ');
        const on = !(r instanceof window.CSSMediaRule) || window.matchMedia(r.media.mediaText).matches;
        // @container 看元素所在的容器多宽，比对时又把“减少动画”定死成开着：这两种里的规则生效不生效这里定不了
        const unsure = r instanceof window.CSSContainerRule || /prefers-reduced-motion/.test(head);
        visit(r.cssRules, media + head + ' / ', uncertain || unsure, active && on);
      }
    }
  };
  for (const sheet of document.styleSheets) {
    try {
      visit(sheet.cssRules, '', false, true);
    } catch {
      /* 别的来源的样式表读不了，跳过 */
    }
  }
  window.__cascade.rules = rules;
}

/**
 * 逐个元素（和它的 ::before 这类）按层叠比谁说了算：!important、选择器的分量、先后；行内样式压过不带 !important 的。
 * @container 和“减少动画”里的规则生效不生效这里定不了：它们算赢，被它们压没压住的也按赢算（宁可少报）。
 * 回 { 键: { p: 写了的属性, w: 这一页赢过的属性 } }，只含这一页里选中过元素的规则。
 */
export function winsInPage() {
  const { rules, cmp } = window.__cascade;
  const PSEUDO_ELEMENT =
    /::?(?:-webkit-[\w-]+|-moz-[\w-]+|before|after|placeholder|selection|marker|backdrop|file-selector-button|first-line|first-letter)(?![\w-])/g;
  // 元素 → { 伪元素|属性: [候选…] }
  const byElement = new Map();
  const out = {};
  const candidates = (el, key) => {
    if (!byElement.has(el)) byElement.set(el, new Map());
    const m = byElement.get(el);
    if (!m.has(key)) m.set(key, []);
    return m.get(key);
  };
  for (const r of rules) {
    const pseudo = (r.part.match(PSEUDO_ELEMENT) || []).pop() || '';
    let els = [];
    try {
      els = document.querySelectorAll(r.part.replace(PSEUDO_ELEMENT, '').trim() || '*');
    } catch {
      /* 浏览器查不了的选择器（hitsInPage 记成查不了），跳过 */
    }
    if (els.length) out[r.key] = { p: r.props.map(([p]) => p), w: [] };
    for (const el of els) for (const [p, imp] of r.props) candidates(el, pseudo + '|' + p).push({ r, imp });
  }
  const beats = (a, b) => (a.imp !== b.imp ? a.imp : cmp(a.r.spec, b.r.spec) || a.r.order - b.r.order) > 0;
  const won = (c, p) => out[c.r.key].w.includes(p) || out[c.r.key].w.push(p);
  /** 一个元素的一个属性：谁说了算 */
  const settle = (el, k, list) => {
    const [pseudo, p] = [k.slice(0, k.indexOf('|')), k.slice(k.indexOf('|') + 1)];
    let w = null;
    for (const c of list)
      if (c.r.uncertain) won(c, p);
      else if (!w || beats(c, w)) w = c;
    const inline = !pseudo && el.style?.getPropertyValue(p);
    if (!w || (inline && (el.style.getPropertyPriority(p) === 'important' || !w.imp))) return;
    // 同一条规则的几个选择器都选中了这个元素：是同一句声明，都算赢
    for (const c of list) if (c.r.order === w.r.order) won(c, p);
  };
  for (const [el, m] of byElement) for (const [k, list] of m) settle(el, k, list);
  return out;
}
