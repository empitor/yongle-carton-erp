// 按字段描述画编辑窗的一格（modules/core/web/FieldKit.tsx）：财务的通用表单窗口和数据管理编辑窗共用。
// 下拉的空项、各种输入框的属性、标签和说明或出错、调用方自己的控件、改了以后回写框里的文字。虚构数据。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Cell, Control, type Spec } from '../web/FieldKit.js';

const control = (spec: Spec, value = '') => renderToStaticMarkup(h(Control, { spec, value, onChange: () => {} }));

test('下拉：空项照 blank 写，不写就没有空项；选项照给的，选中现在的值；必填、读屏名、禁用照写', () => {
  const options = [['a', '甲'], ['b', '乙']] as const;
  const html = control(
    { label: '类别', kind: 'select', options, blank: '未选择', required: true, ariaLabel: '虚构 类别', disabled: true },
    'b',
  );
  assert.match(html, /^<select required="" disabled="" aria-label="虚构 类别">/);
  assert.match(html, /<option value="">未选择<\/option><option value="a">甲<\/option><option value="b" selected="">乙<\/option>/);
  const bare = control({ label: '类别', kind: 'select', options }, 'a');
  assert.doesNotMatch(bare, /value=""/, '不写 blank 没有空项');
  assert.doesNotMatch(bare, /required|disabled|aria-/, '没写的属性不画');
});

test('输入框按 kind 定 type（不写是文字框）；多行框带行数和占位；数字框带手机键盘、上下限、步长', () => {
  assert.match(control({ label: '名称', placeholder: '未填写' }, '虚构'), /^<input type="text" placeholder="未填写" value="虚构"\/>$/);
  for (const kind of ['number', 'date', 'month', 'time'] as const)
    assert.match(control({ label: '某项', kind }), new RegExp('type="' + kind + '"'));
  assert.equal(
    control({ label: '备注', kind: 'textarea', rows: 3, placeholder: '写备注' }, '多行'),
    '<textarea rows="3" placeholder="写备注">多行</textarea>',
  );
  assert.match(
    control({ label: '税率', kind: 'number', inputMode: 'decimal', min: 0, max: 100, step: 0.01 }),
    /type="number" inputMode="decimal" min="0" max="100" step="0.01"/,
  );
});

test('一格：标签带必填星号、说明在下面、占几列；有出错时出错代替说明、标红并标 aria-invalid', () => {
  const html = renderToStaticMarkup(
    h(Cell, { spec: { label: '金额', required: true, hint: '按元填', span: 2 }, value: '', onChange: () => {} }),
  );
  assert.match(html, /^<label class="field form-field span-2">/);
  assert.match(html, /金额<em class="required-mark" aria-label="必填">\*<\/em>/);
  assert.match(html, /<input required="" type="text" value=""\/><small class="form-field-hint">按元填<\/small>/);
  const wrong = renderToStaticMarkup(
    h(Cell, { spec: { label: '金额', hint: '按元填', error: '最多两位小数' }, value: '1.234', onChange: () => {} }),
  );
  assert.match(wrong, /class="field form-field span-1 has-error"/);
  assert.match(wrong, /aria-invalid="true"/);
  assert.match(wrong, /<small class="form-field-error" role="alert">最多两位小数<\/small>/);
  assert.doesNotMatch(wrong, /按元填/, '出错时不再写说明');
});

test('一格给 control：放调用方画好的控件（业务控件从这里进来），不另画通用控件；标签、说明照样画', () => {
  const html = renderToStaticMarkup(
    h(Cell, { spec: { label: '往来单位', kind: 'select', hint: '先选单位' }, control: h('span', null, '虚构选择器') }),
  );
  assert.match(html, /往来单位<\/span><span>虚构选择器<\/span><small class="form-field-hint">先选单位<\/small>/);
  assert.doesNotMatch(html, /<select|<input/);
});

test('改了以后回写框里的文字（转成金额、编号、空值是调用方的事）', () => {
  type Changing = ReactElement<{ onChange: (e: { currentTarget: { value: string } }) => void }>;
  for (const kind of ['select', 'textarea', 'text', 'number'] as const) {
    const got: string[] = [];
    const el = Control({ spec: { label: '某项', kind }, value: '', onChange: (text) => got.push(text) }) as Changing;
    el.props.onChange({ currentTarget: { value: '12' } });
    assert.deepEqual(got, ['12'], kind);
  }
});
