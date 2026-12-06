import { useState, type ComponentProps } from 'react';
import { ManagementDialog } from '../../core/web/index';
import { Combobox } from '../../core/web/index';
import { EditorFooter, FormField, FormMessage, FormSection } from '../../core/web/index';
import { useAction, useAuthState, useLoad } from '../../core/web/index';
import { fieldRegistry, today } from '../../core/shared/index';
import { operationsSharedForAdmin } from '../shared/index.js';
import '../../sales/shared/index.js';
import { readCatalog } from './lookups-api';
import { moveStock } from './stock-api';
import type { OperationsWebForAdmin } from './sockets/operations-web-for-admin';

const FORM_ID = 'stock-movement-form';
/** 操作类型：手动入库、手动出库、盘点调整（和服务端出入库规则同一组取值） */
type MoveAction = (typeof operationsSharedForAdmin.movementSchema.shape.action.options)[number];

type Props = ComponentProps<OperationsWebForAdmin['MovementDialog']>;

function useMovementForm({ item, saved }: Pick<Props, 'item' | 'saved'>) {
  const actor = useAuthState()?.actor;
  const [requestId] = useState(() => crypto.randomUUID()),
    [action, setAction] = useState<MoveAction>('in'),
    [quantity, setQuantity] = useState(''),
    [date, setDate] = useState(today()),
    [notes, setNotes] = useState(''),
    [orderId, setOrderId] = useState(''),
    [agreed, setAgreed] = useState(false);
  const all = !!actor?.superAdminMode;
  const ordersLoad = useLoad(String(all), () => readCatalog(['orders'], { all }).then((lists) => lists.orders));
  const orders = ordersLoad.data || [];
  const { busy, error, run } = useAction();
  const direct = !!actor?.localAdministrator;
  const submit = () => {
    void run(async () => {
      await moveStock(item, {
        expectedVersion: item.version,
        requestId,
        action,
        quantity,
        date,
        notes,
        customerOrderId: orderId ? Number(orderId) : null,
        acknowledged: true,
      });
      saved();
    });
  };
  return { action, setAction, quantity, setQuantity, date, setDate, notes, setNotes, orders, orderId, setOrderId,
    agreed, setAgreed, direct, busy, error: error || ordersLoad.error, submit };
}

function MovementQuantityFields({ field, unit }: { field: ReturnType<typeof useMovementForm>; unit: string }) {
  const { action, setAction, quantity, setQuantity, date, setDate } = field;
  return (
    <FormSection title="怎么变" columns={3}>
      <FormField label="操作类型">
        <select
          aria-label="操作类型"
          value={action}
          onChange={(e) => {
            const picked = operationsSharedForAdmin.movementSchema.shape.action.safeParse(e.target.value);
            if (picked.success) setAction(picked.data);
          }}
        >
          <option value="in">手动入库</option>
          <option value="out">手动出库</option>
          <option value="adjust">盘点调整</option>
        </select>
      </FormField>
      <FormField
        label={(action === 'adjust' ? '实盘数量' : '本次数量') + '（' + unit + '）'}
        required
        hint={action === 'adjust' ? '填盘点后的实际总数' : undefined}
      >
        <input
          aria-label={action === 'adjust' ? '实盘数量' : '本次数量'}
          required
          inputMode="decimal"
          value={quantity}
          onChange={(e) => setQuantity(e.target.value)}
        />
      </FormField>
      <FormField label="业务日期" required>
        <input
          type="date"
          aria-label="业务日期"
          required
          value={date}
          onChange={(e) => setDate(e.target.value)}
        />
      </FormField>
    </FormSection>
  );
}

function MovementReasonFields({ field }: { field: ReturnType<typeof useMovementForm> }) {
  const { action, notes, setNotes, orders, orderId, setOrderId, direct, agreed, setAgreed } = field;
  return (
    <>
      <FormSection title="为什么">
        <FormField label={action === 'adjust' ? '盘点原因' : '用途'} required span="full">
          <textarea
            aria-label="出入库用途 / 盘点原因"
            required
            maxLength={1000}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </FormField>
        <FormField label={fieldRegistry.label('customerOrderId')}>
          <Combobox
            ariaLabel={fieldRegistry.label('customerOrderId')}
            placeholder="不关联"
            value={String(orderId)}
            onChange={setOrderId}
            options={[
              { value: '', label: '不关联' },
              ...orders.map((o) => ({
                value: String(o.id),
                label: o.number,
                hint: o.customerName,
              })),
            ]}
          />
        </FormField>
      </FormSection>
      {!direct && (
        <label className="pur-agreement">
          <input
            type="checkbox"
            required
            checked={agreed}
            onChange={(e) => setAgreed(e.target.checked)}
          />
          已核对实物和数量，确认登记这笔流水。
        </label>
      )}
    </>
  );
}

/**
 * 手动入库、出库和盘点调整（库存页的“出入库 / 盘点”，数据管理里的库存品也打开它）。
 * 每笔都留原余额、变动量、结果余额和操作人。能关联的客户订单打开窗口时读（超级管理员模式连同已归档的）。
 */
export function MovementDialog({ item, close, saved }: Props) {
  const field = useMovementForm({ item, saved });
  const { busy, direct, agreed, error, submit } = field;
  return (
    <ManagementDialog
      title={'出入库 / 盘点 · ' + item.name}
      subtitle={'当前库存 ' + item.quantity + ' ' + item.unit}
      size="md"
      close={close}
      busy={busy}
      footer={
        <EditorFooter note="每笔都记下原余额、变动量、结果余额和操作人。">
          <button type="button" className="secondary" disabled={busy} onClick={close}>
            取消
          </button>
          <button
            type="submit"
            form={FORM_ID}
            className="primary"
            disabled={busy || (!direct && !agreed)}
          >
            {busy ? '正在登记…' : '确认库存变动'}
          </button>
        </EditorFooter>
      }
    >
      <form
        id={FORM_ID}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <FormMessage>{error}</FormMessage>
        <MovementQuantityFields field={field} unit={item.unit} />
        <MovementReasonFields field={field} />
      </form>
    </ManagementDialog>
  );
}
