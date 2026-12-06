// 对外接口：别的模块只能从这里引用这个模块
import type { AdminService, CompletionInfoProps, DocumentExportProps, ReadRelated, ReceiptHistoryProps, RecordDialog, RecordDialogProps, RecordLifecycleProps, Related, RelatedBusinessProps } from './slots';
import type { RecordSlotData, RecordStep, RelatedData } from './record-slot-data';
export { call } from './call';
// 只有前端用的页面登记读法（标题、分组、页签地址）和金额写法（币种、单价、成本、税率步长）各合成一个出口：
// 定义和两端都用的同一套规则放在共用层文件里
export * as pageKit from './page-kit';
export * as moneyKit from './money-kit';
export { default as BrandLogo } from './BrandLogo';
export { default as Combobox } from './Combobox';
export { emit, listen, notify, readNotice } from './events';
export { pageRefresh } from './page-refresh';
export type { NoticeTone } from './events';
export { default as ConfirmDialog, useConfirm } from './ConfirmDialog';
export { DataRow, DataTable, SelectAll, SelectRow, col, mon } from './DataTable';
export type { Col } from './DataTable';
export { default as DateFilter } from './DateFilter';
export { presetRange } from './date-range';
export { default as DetailPanel } from './DetailPanel';
export { EditorFooter, FormField, FormGroup, FormSection, RowDelete } from './Editor';
export * as FieldKit from './FieldKit';
export { FormMessage, Loading, loadingText } from './Message';
export { SuperModeNotice } from './SuperModeNotice';
export { default as ErrorBoundary } from './ErrorBoundary';
export { default as ListToolbar, FilterRow, ListToolbarParts } from './ListToolbar';
export { EmptyState, ListSummary, PageHeading, Pagination, TableRegion, useResettingPage } from './ListLayout';
export { Markdown } from './Markdown';
export { default as ManagementDialog } from './ManagementDialog';
export { centsInput, toCents, yuan } from './money';
export { default as MoreMenu } from './MoreMenu';
export { default as PasswordField, LabeledPasswordField } from './PasswordField';
export { drawPdfPage, openPdf } from './pdf';
export type { PdfDocument } from './pdf';
export { isPhoneNow, prefersReducedMotion, useIsPhone } from './phone';
export { imeKey } from './ime-keys';
export { sumByUnit } from './quantity-sum';
export { ActionBar, MenuItem } from './Actions';
export type { RecordAction } from './Actions';
export { Facts, Hint, Progress, Section, StatusChip } from './Record';
export type { Tone } from './Record';
export { default as Segmented } from './Segmented';
export { default as SelectionBar } from './SelectionBar';
export { authChanged, canEditBusiness, canViewFinance, readOnlyNotice, useAuthState } from './auth-state';
export type { AuthState } from './auth-state';
export { readJson, textField } from './read-body';
export { readEventStream } from './event-stream';
export { isConflict, isNetworkError, readAuthState, request, retryWhenBusy, serviceUnavailable, throwIfFailed } from './http';
export { registerAccountSessionReader, SlotProvider, useAdmin, useSlots } from './slots';
export type { FileSaver, Slots, UiComponent } from './slots';
export { useAction, useBusinessRevision, useLoad } from './data-hooks';
export { afterBackLayersClosed, closeTopLayer, hasBackLayer, useBackLayer } from './back-layers';
export { useSaveFile } from './save-file';
export { stepper } from './stepper';
export { beijingTime } from './time';
export { theme } from './theme';

export { statusTone } from './status-tone';
export { readCatalog } from './catalog';
export type { CatalogOptions, CatalogReaders } from './catalog';
export type { CatalogNeed } from './useCatalog';

// 业务记录共用件和业务插槽各合成一个对象；带类型参数的类型单独转出
export { RecordKit } from './record-kit';
export type { RecordKitTypes } from './record-kit';
export type { VersionedForm } from './versioned-form';
export type { BusinessRecordProps, ListPanelProps, RecordListDefinition } from './BusinessRecords';
export type { BulkPlanner } from './bulk-actions';
export type { CellProps } from './record-cells';
export type { ActionContext } from './record-action-types';
export { BusinessSlots } from './business-slots';

/** 装配提供插槽的业务类型，基础模块提供各模块共用的引用。 */
export type BusinessSlotTypes = RecordSlotData['batch'] & {
  AdminService: AdminService;
  CompletionInfoProps: CompletionInfoProps;
  DocumentExportProps: DocumentExportProps;
  ReadRelated: ReadRelated;
  ReceiptHistoryProps: ReceiptHistoryProps;
  RecordDialog: RecordDialog;
  RecordDialogProps: RecordDialogProps;
  RecordLifecycleProps: RecordLifecycleProps;
  RecordStep: RecordStep;
  Related: Related;
  RelatedBusinessProps: RelatedBusinessProps;
  RelatedData: RelatedData;
};
