// 给别的模块嵌的订单、客户、产品小件：尺寸单位、含税方式、联系人、唛头、产品同族；合成一个对象经 index.ts 对外
import ContactSection from './ContactSection';
import DimensionUnitSelect from './DimensionUnitSelect';
import { ArchiveFooter, ContactSection as ContactFields } from './party-fields';
import ProductMarks, { MarkCards } from './ProductMarks';
import TaxModeSelect from './TaxModeSelect';
import { useRecordFamily } from './useProductFamily';

export const SalesParts = {
  DimensionUnitSelect,
  TaxModeSelect,
  ContactSection,
  ContactFields,
  ArchiveFooter,
  ProductMarks,
  MarkCards,
  useRecordFamily,
};
