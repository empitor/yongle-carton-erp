import { deletionBusiness, type FlowKind, type RecordEntity } from '../shared/deletion-business.js';
import type { ComponentProps } from 'react';
import type { LifecyclePagesForApp } from './sockets/lifecycle-pages-for-app';

/** 下拉选的是不是装配时登记的单据种类、档案种类 */
const isFlowKind = (value: unknown): value is FlowKind => deletionBusiness().flowKinds.some((kind) => kind === value);
const isRecordEntity = (value: string): value is RecordEntity => deletionBusiness().recordEntities.some((entity) => entity === value);

/** 归档种类由装配层交给各业务页。 */
export default function TrashPage({ selection, change }: ComponentProps<LifecyclePagesForApp['TrashPage']>) {
  return (
  <div className="recycle-heading">
    <p>已归档的记录可以恢复、编辑或删除。</p>
    {/* 10 类对象用一个下拉选，不再摆两排页签 */}
    <label className="recycle-picker">
      <span>查看</span>
      <select
        aria-label="查看哪一类已归档记录"
        value={selection.flow ? 'flow:' + selection.flow : selection.entity}
        onChange={(e) => {
          const v = e.target.value;
          const flowKind = v.slice('flow:'.length);
          if (v.startsWith('flow:') && isFlowKind(flowKind)) change({ ...selection, flow: flowKind });
          else if (isRecordEntity(v)) change({ entity: v, flow: null });
        }}
      >
        <optgroup label="档案和订单">
          <option value="orders">订单</option>
          <option value="customers">客户</option>
          <option value="products">产品</option>
          <option value="suppliers">供应商</option>
          <option value="purchases">采购单</option>
          <option value="stock_items">库存品</option>
        </optgroup>
        <optgroup label="单据">
          <option value="flow:arrival">到货</option>
          <option value="flow:task">生产任务</option>
          <option value="flow:production">完工记录</option>
          <option value="flow:delivery">送货</option>
        </optgroup>
      </select>
    </label>
  </div>
  );
}
