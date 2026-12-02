import type { OperationsApi } from '../shared/index.js';
import { call, type VersionedForm, RecordKit } from '../../core/web/index';

const operations = call<OperationsApi>();

/** 存好的供应商（带采购历史） */
export type SavedSupplier = OperationsApi['POST /suppliers']['response'];

export const saveSupplier = (id: number | undefined, form: VersionedForm<OperationsApi['POST /suppliers']['body']>) =>
  id
    ? operations('PUT /suppliers/:id', { params: { id }, body: RecordKit.edited(form) })
    : operations('POST /suppliers', { body: form });
