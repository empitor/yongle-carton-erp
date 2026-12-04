import { fieldRegistry } from '../../core/shared/index.js';
import { orderTaxModeHint } from '../shared/order-tax.js';
import { salesRoundingForImport } from '../shared/index.js';
import { FormField, FormSection } from '../../core/web/index';
import OrderCosts from './OrderCosts';
import OrderTaxRateField from './OrderTaxRateField';
import TaxModeSelect from './TaxModeSelect';
import type { CostDraft, OrderExtras } from './order-draft';

/** 金额结算的两种选法：下拉框按共用的叫法列，选中的按这里取值 */
const roundingChoices = salesRoundingForImport.roundingPolicies.map((value) => ({
  value,
  label: salesRoundingForImport.roundingPolicyLabels[value],
})) satisfies readonly { value: OrderExtras['roundingPolicy']; label: string }[];

/**
 * 订单编辑窗里收起来的“更多信息”：供应方、税率和含税口径、金额结算、合同条件、预估成本。
 * 用得少，默认收起；合计有不足一分的尾数要选结算方式时由编辑窗自动展开（open）。
 */
export default function OrderMoreInfo({
  open,
  setOpen,
  extras,
  setExtras,
  costed,
  setCosted,
  costs,
  setCosts,
  costText,
  profitText,
}: {
  open: boolean;
  setOpen: (open: boolean) => void;
  extras: OrderExtras;
  setExtras: (update: (v: OrderExtras) => OrderExtras) => void;
  costed: boolean;
  setCosted: (costed: boolean) => void;
  costs: CostDraft;
  setCosts: (update: (c: CostDraft) => CostDraft) => void;
  costText: string;
  profitText: string;
}) {
  return (
    <details
      className="sales-more-info"
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>
        更多信息
        <small>供应方、税费、合同条件、金额结算、预估成本</small>
      </summary>
      <OrderTerms extras={extras} setExtras={setExtras} />
      <OrderCosts
        costed={costed}
        setCosted={setCosted}
        costs={costs}
        setCosts={setCosts}
        costText={costText}
        profitText={profitText}
      />
    </details>
  );
}


function OrderTerms({ extras, setExtras }: { extras: OrderExtras; setExtras(update: (value: OrderExtras) => OrderExtras): void }) {
  return (
    <FormSection title="供应方、税费和结算" columns={4}>
      <FormField label={fieldRegistry.label('supplierName')} span={2} hint="客户采购单上写的供货单位，可不填">
        <input
          maxLength={100}
          data-field={fieldRegistry.label('supplierName')}
          value={extras.supplierName}
          onChange={(e) => setExtras((v) => ({ ...v, supplierName: e.target.value }))}
        />
      </FormField>
      <OrderTaxRateField tax={extras} change={(taxRate) => setExtras((v) => ({ ...v, taxRate }))} />
      <FormField label={fieldRegistry.label('taxMode')} hint={orderTaxModeHint(extras.taxText, extras.taxMode)}>
        <TaxModeSelect
          label={fieldRegistry.label('taxMode')}
          blank="未填写"
          value={extras.taxMode}
          onChange={(taxMode) => setExtras((v) => ({ ...v, taxMode }))}
        />
      </FormField>
      <FormField label={fieldRegistry.label('roundingPolicy')} span={2} hint="不会自动加减税">
        <select
          value={extras.roundingPolicy}
          onChange={(e) => {
            const chosen = roundingChoices.find((c) => c.value === e.target.value);
            if (chosen) setExtras((v) => ({ ...v, roundingPolicy: chosen.value }));
          }}
        >
          {roundingChoices.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
      </FormField>
      <FormField label={fieldRegistry.label('terms')} span="full">
        <input
          maxLength={4000}
          value={extras.terms}
          onChange={(e) => setExtras((v) => ({ ...v, terms: e.target.value }))}
        />
      </FormField>
    </FormSection>
  );
}
