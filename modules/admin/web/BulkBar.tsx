import { SelectionBar } from '../../core/web/index';
import { dataManagementFieldName } from '../shared/managed-fields.js';
import { isFlowKind } from '../../flow/shared/index.js';
import type { DataAction, ListedRecord } from './record-types';

/**
 * 批量修改能改的几项：备注都能改，订单、采购单还有日期和状态；单据的业务日期只对还没核对的
 * （已生效的改日期走“更正××单”，服务端也会拒）
 */
const batchFields = (module: string, chosen: ListedRecord[]) => [
  'notes',
  ...(module === 'orders'
    ? ['orderDate', 'deliveryDate', 'status']
    : module === 'purchases'
      ? ['orderDate', 'expectedDate', 'status']
      : isFlowKind(module) && chosen.every((r) => r.record.status === 'draft')
        ? ['date']
        : []),
];

/** 批量修改那一行选的字段和填的值：选择条收起后留着，下次勾选接着用（由数据管理窗口保管） */
export type BatchDraft = { key: string; value: string };

/**
 * 选中几条以后的选择条（全站的 SelectionBar）：主按钮“批量修改”（AI 识别文件没有），
 * “更多”里批量归档、批量恢复，分隔线下批量删除，再是“清除选择”。
 * 点了“批量修改”选择条上面再出一行：选字段、填新值，“核对并批量保存”先弹确认窗（由数据管理窗口弹）。
 * 数据管理窗口把它放进窗口底栏（ManagementDialog 的 footer），不压住列表。
 */
export default function BulkBar({
  module,
  chosen,
  busy,
  act,
  remove,
  clear,
  batch,
  setBatch,
  draft,
  setDraft,
  confirmBatch,
}: {
  module: string;
  chosen: ListedRecord[];
  busy: boolean;
  act: (action: DataAction, rows: ListedRecord[]) => void;
  /** 删除选中的：业务记录先看影响清单，AI 识别文件先确认 */
  remove: (rows: ListedRecord[]) => void;
  clear: () => void;
  /** “批量修改”那一行开没开：办完一件事由数据管理窗口收起 */
  batch: boolean;
  setBatch: (open: boolean) => void;
  draft: BatchDraft;
  setDraft: (draft: BatchDraft) => void;
  confirmBatch: (patch: Record<string, string>) => void;
}) {
  const fields = batchFields(module, chosen);
  // 换了模块或勾选，上次选的字段这回不能改了，就改备注
  const key = fields.includes(draft.key) ? draft.key : 'notes';
  // 填值那一行开着时下一步是“核对并批量保存”，“批量修改”退成次要（一块区域只一个实心主按钮）
  const edit =
    module === 'workspaces' ? undefined : { label: '批量修改', pressed: batch, onClick: () => setBatch(!batch) };
  return (
    <div className="adm-data-selection">
      {batch && (
        <div className="adm-data-batch">
          <span>把选中的记录的</span>
          <select
            aria-label="批量修改字段"
            value={key}
            onChange={(e) => setDraft({ ...draft, key: e.target.value })}
          >
            {fields.map((k) => (
              <option key={k} value={k}>
                {dataManagementFieldName(k, '', module)}
              </option>
            ))}
          </select>
          <span>改为</span>
          <input
            aria-label="批量修改值"
            value={draft.value}
            onChange={(e) => setDraft({ ...draft, value: e.target.value })}
          />
          <button className="primary" onClick={() => confirmBatch({ [key]: draft.value })}>
            核对并批量保存
          </button>
        </div>
      )}
      <SelectionBar
        count={chosen.length}
        unit="条"
        primary={batch ? undefined : edit}
        secondary={batch ? edit : undefined}
        more={[
          { label: '批量归档', disabled: busy, onClick: () => act('archive', chosen) },
          { label: '批量恢复', disabled: busy, onClick: () => act('restore', chosen) },
          { label: '批量删除', danger: true, disabled: busy, onClick: () => remove(chosen) },
        ]}
        onClear={clear}
      />
    </div>
  );
}
