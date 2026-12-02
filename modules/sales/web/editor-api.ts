import type { RecordsApi } from '../shared/index.js';
import { call, type VersionedForm, RecordKit } from '../../core/web/index';

const records = call<RecordsApi>();

/** 订单：新建带上防重复请求号 requestId（编辑窗每开一次给一个，重试、连点只建一张） */
export const saveOrder = (id: number | undefined, form: VersionedForm<Omit<RecordsApi['POST /orders']['body'], 'requestId'>>, requestId: string) =>
  id
    ? records('PUT /orders/:id', { params: { id }, body: RecordKit.edited(form) })
    : records('POST /orders', { body: { ...form, requestId } });

/** 这张订单上订单明细只在这张订单里的产品（换客户时这些原客户产品会跟着改归新客户） */
export const soleOrderProducts = (id: number) => records('GET /orders/:id/sole-products', { params: { id } });

export const saveCustomer =(id: number | undefined, form: VersionedForm<RecordsApi['POST /customers']['body']>) =>
  id ? records('PUT /customers/:id', { params: { id }, body: RecordKit.edited(form) }) : records('POST /customers', { body: form });

export const saveProduct = (id: number | undefined, form: VersionedForm<RecordsApi['POST /products']['body']>) =>
  id ? records('PUT /products/:id', { params: { id }, body: RecordKit.edited(form) }) : records('POST /products', { body: form });
