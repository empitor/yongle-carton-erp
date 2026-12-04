// 客户、厂区、供应商、产品编辑窗的长度上限只一处：输入框上不写字面数，取 modules/core/shared/domain.ts 的 textRules.limits 和名称上限。
// 客户编辑窗、供应商编辑窗各自的渲染与字段校验测试归各自模块的 tests/。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

test('档案编辑窗的输入框上限不写字面数，只取校验那一份', () => {
  const files = ['sales/CustomerEditor', 'operations/SupplierEditor', 'sales/CustomerSites', 'sales/party-fields', 'sales/ProductEditor'].map(
    (name) => {
      const [module, component] = name.split('/');
      return 'modules/' + module + '/web/' + component + '.tsx';
    },
  );
  const source = (file: string) => readFileSync(new URL('../../' + file, import.meta.url), 'utf8');
  const literal = files.filter((file) => /maxLength=(\{\s*\d|"\d)/.test(source(file)));
  assert.deepEqual(literal, []);
});
