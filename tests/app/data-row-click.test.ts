// 列表的一行（modules/core/web/DataTable.tsx 的 DataRow）：点在格子上打开这一行；点在行里的按钮、链接、输入框，以及“更多”菜单
// （MoreMenu 的 details：summary、菜单项、菜单的边距和空隙）上不打开（它们自己处理，数据管理的每行“更多”就靠这个）。
// 列表放在收起式分节（财务的 details）里时，行外面的 details 不算，点行照常打开。
// 测试环境没有 DOM，用带父元素、closest 和 contains 顺着祖先链找的假元素。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DataRow } from '../../modules/core/web/index.js';

type RowProps = { onClick: (e: { target: EventTarget; currentTarget: EventTarget }) => void };

/** 假元素：closest 从自己往上找标签名，contains 看对方的祖先链里有没有自己 */
function fakeElements() {
  const had = 'Element' in globalThis;
  class FakeElement extends EventTarget {
    constructor(
      readonly tag: string,
      readonly parent: FakeElement | null = null,
    ) {
      super();
    }
    closest(selector: string): FakeElement | null {
      const tags = selector.split(',');
      for (let at: FakeElement | null = this; at; at = at.parent) if (tags.includes(at.tag)) return at;
      return null;
    }
    contains(other: FakeElement) {
      for (let at: FakeElement | null = other; at; at = at.parent) if (at === this) return true;
      return false;
    }
  }
  if (!had) Reflect.set(globalThis, 'Element', FakeElement);
  /** 行外面的祖先、行里面从格子往里的一串标签：返回行和最里面那个 */
  const path = (outside: string[], inside: string[]) => {
    assert.ok(!had, '测试环境已有 Element，换不成假元素');
    let at: FakeElement | null = null;
    for (const tag of outside) at = new FakeElement(tag, at);
    const row = new FakeElement('tr', at);
    let target = new FakeElement('td', row);
    for (const tag of inside) target = new FakeElement(tag, target);
    return { row, target };
  };
  return { path, restore: () => had || Reflect.deleteProperty(globalThis, 'Element') };
}

test('点行里的控件和“更多”菜单（含菜单的空白处）不打开这一行，点格子打开；列表在 details 分节里照样打开', () => {
  const { path, restore } = fakeElements();
  try {
    let opened = 0;
    // DataRow 用了 hook（选择模式登记带勾选框的行），要在组件渲染里调，拿到它画出的那个 tr
    let row!: ReactElement<RowProps>;
    const Capture = () => {
      row = DataRow({ open: () => opened++, children: h('td') }) as ReactElement<RowProps>;
      return null;
    };
    renderToStaticMarkup(h(Capture));
    const click = (inside: string[], outside = ['main', 'table', 'tbody']) => {
      const { row: tr, target } = path(outside, inside);
      row.props.onClick({ target, currentTarget: tr });
    };
    for (const tag of ['button', 'a', 'input', 'select', 'label']) click([tag]);
    click(['details', 'summary']);
    click(['details', 'summary', 'svg']);
    click(['details', 'div']);
    click(['details', 'div', 'button']);
    assert.equal(opened, 0, '点在行里的控件和“更多”菜单上不打开这一行');
    click([]);
    click(['strong']);
    assert.equal(opened, 2, '点在格子和格子里的字上打开这一行');
    const folded = ['main', 'details', 'div', 'table', 'tbody'];
    click([], folded);
    click(['strong'], folded);
    assert.equal(opened, 4, '列表在收起式分节（details）里，点行照常打开');
    click(['details', 'summary'], folded);
    click(['button'], folded);
    assert.equal(opened, 4, '分节里的列表，点行里的控件照样不打开');
  } finally {
    restore();
  }
});
