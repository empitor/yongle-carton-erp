import type { z } from 'zod';
import type { FlowKind, RecordEntity } from './record-types.js';
import type { DeletionApi as DeletionContract } from './deletion-api.js';
import { deletionDisplay } from './deletion-headline.js';
import { deletionSchemas } from './deletion-request.js';
import type { LifecycleApi as ArchiveContract } from './lifecycle-api.js';

type SelectionKinds = readonly (RecordEntity | FlowKind)[];
export type DeletionApi = DeletionContract<SelectionKinds>;
export type LifecycleApi = ArchiveContract<RecordEntity>;
export type { FlowKind, RecordEntity };

type DeletionRegistration = {
  display: Parameters<typeof deletionDisplay>[0];
  selectionKinds: SelectionKinds;
  flowKinds: readonly FlowKind[];
  flowEntity(kind: FlowKind): string;
  flowNames: Readonly<Record<FlowKind, string>>;
  recordNames: Readonly<Record<string, string>>;
  movementSource: { purchaseReturn: string; reversal: string };
  inventoryDocuments: {
    kindOf(row?: Readonly<Record<string, unknown>>): unknown;
    countsWhenKept(row: Readonly<Record<string, unknown>>): boolean;
  };
  recordEntities: readonly RecordEntity[];
  stockWord(kinds: readonly string[]): string;
  movementWord(directions: { in: number; out: number }): string;
};

type DeletionBusiness = Omit<DeletionRegistration, 'display' | 'selectionKinds'>
  & ReturnType<typeof deletionDisplay> & DeletionSchemas;
let registered: DeletionBusiness | undefined;

export function registerDeletionBusiness({ display, selectionKinds, ...rules }: DeletionRegistration) {
  if (registered) throw new Error('删除归档的业务规则已经装配。');
  registered = { ...deletionDisplay(display), ...deletionSchemas(selectionKinds), ...rules };
}

export function deletionBusiness() {
  if (!registered) throw new Error('使用删除归档前需要装配业务规则。');
  return registered;
}

export function isFlowKind(value: unknown): value is FlowKind {
  return deletionBusiness().flowKinds.some((kind) => kind === value);
}

export function isRecordEntity(value: string): value is RecordEntity {
  return deletionBusiness().recordEntities.some((entity) => entity === value);
}

type DeletionSchemas = ReturnType<typeof deletionSchemas<SelectionKinds>>;
export type DeletionSelection = z.output<DeletionSchemas['deletionSelection']>;
export type DeletionRequest = z.output<DeletionSchemas['deletionRequestSchema']>;
export type DeletionResult = z.output<DeletionSchemas['deletionResultSchema']>;
