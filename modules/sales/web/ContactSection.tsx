import { fieldRegistry } from '../../core/shared/index.js';
import { Facts, Section } from '../../core/web/index';
import '../shared/index.js';
import type { Contact } from './sockets/sales-parts';

/** 客户、供应商详情的“联系方式”：联系人、联系方式、地址、备注，两边同一份。 */
export default function ContactSection({ row }: { row: Contact }) {
  return (
    <Section title="联系方式">
      <Facts
        items={[
          { label: fieldRegistry.label('contact'), value: row.contact },
          { label: fieldRegistry.label('phone'), value: row.phone },
          { label: fieldRegistry.label('address'), value: row.address, wide: true },
          { label: fieldRegistry.label('notes'), value: row.notes, wide: true },
        ]}
      />
    </Section>
  );
}
