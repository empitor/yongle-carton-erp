// 给单据流转、采购库存、识别导入嵌的订单、客户、产品小件，合成插座值经 index.ts 对外
import ContactSection from './ContactSection';
import DimensionUnitSelect from './DimensionUnitSelect';
import { ArchiveFooter, ContactSection as ContactFields } from './party-fields';
import ProductMarks from './ProductMarks';
import TaxModeSelect from './TaxModeSelect';
import { ORDER_LINES_TITLE, orderLineAmount, orderLineExtra } from './OrderLinesView';
import type { SalesParts } from './sockets/sales-parts';
import { useRecordFamily } from './useProductFamily';

export const salesParts: SalesParts = {
  DimensionUnitSelect,
  ContactSection,
  ContactFields,
  ArchiveFooter,
  ProductMarks,
  useRecordFamily,
  ORDER_LINES_TITLE,
  orderLineAmount,
  orderLineExtra,
  TaxModeSelect,
};
