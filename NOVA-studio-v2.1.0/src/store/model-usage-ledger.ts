import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import localforage from "localforage";
import { sanitizeModelUsageTotals, type ModelUsageTotals } from "../lib/ai/model-usage";
import { createLocalforageStorage } from "./utils/localforage-storage";

const MAX_RECORDED_USAGE_OPERATIONS = 20_000;

const emptyTotals = (): ModelUsageTotals => ({
  requests: 0,
  apiRequests: 0,
  localCliRequests: 0,
  inputTokens: 0,
  outputTokens: 0,
  totalTokens: 0,
  cachedInputTokens: 0,
  reasoningTokens: 0,
});

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function safeTaskId(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const id = value.trim();
  return /^[A-Za-z0-9][A-Za-z0-9:._-]{0,255}$/.test(id) ? id : undefined;
}

function safeTaskIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const unique = new Set<string>();
  for (const candidate of value) {
    const id = safeTaskId(candidate);
    if (id) unique.add(id);
  }
  return [...unique].slice(-MAX_RECORDED_USAGE_OPERATIONS);
}

function boundedSum(current: number, addition: number): number {
  return Math.min(Number.MAX_SAFE_INTEGER, current + addition);
}

function addTotals(current: ModelUsageTotals, addition: ModelUsageTotals): ModelUsageTotals {
  return {
    requests: boundedSum(current.requests, addition.requests),
    apiRequests: boundedSum(current.apiRequests, addition.apiRequests),
    localCliRequests: boundedSum(current.localCliRequests, addition.localCliRequests),
    inputTokens: boundedSum(current.inputTokens, addition.inputTokens),
    outputTokens: boundedSum(current.outputTokens, addition.outputTokens),
    totalTokens: boundedSum(current.totalTokens, addition.totalTokens),
    cachedInputTokens: boundedSum(current.cachedInputTokens, addition.cachedInputTokens),
    reasoningTokens: boundedSum(current.reasoningTokens, addition.reasoningTokens),
  };
}

export interface PersistedModelUsageLedger {
  subagentTotals: ModelUsageTotals;
  recordedSubagentTaskIds: string[];
  auxiliaryTotals: ModelUsageTotals;
  recordedAuxiliaryUsageIds: string[];
}

export function sanitizePersistedModelUsageLedger(value: unknown): PersistedModelUsageLedger {
  const raw = asRecord(value);
  return {
    subagentTotals: sanitizeModelUsageTotals(raw?.subagentTotals) ?? emptyTotals(),
    recordedSubagentTaskIds: safeTaskIds(raw?.recordedSubagentTaskIds),
    auxiliaryTotals: sanitizeModelUsageTotals(raw?.auxiliaryTotals) ?? emptyTotals(),
    recordedAuxiliaryUsageIds: safeTaskIds(raw?.recordedAuxiliaryUsageIds),
  };
}

interface ModelUsageLedgerState extends PersistedModelUsageLedger {
  _hasHydrated: boolean;
  recordSubagentUsage: (taskId: string, usage: ModelUsageTotals) => void;
  recordAuxiliaryUsage: (operationId: string, usage: ModelUsageTotals) => void;
}

const persistentLedgerStorage = createLocalforageStorage(
  localforage.createInstance({ name: "nova-model-usage-ledger" }),
);

// Vitest/Node has no IndexedDB or LocalStorage backend. Keep the same async
// storage contract there without attempting to initialize a browser database.
// Tauri and browser builds always use the durable LocalForage adapter.
const inMemoryLedgerValues = new Map<string, string>();
const inMemoryLedgerStorage = {
  getItem: async (name: string): Promise<string | null> =>
    inMemoryLedgerValues.get(name) ?? null,
  setItem: async (name: string, value: string): Promise<void> => {
    inMemoryLedgerValues.set(name, value);
  },
  removeItem: async (name: string): Promise<void> => {
    inMemoryLedgerValues.delete(name);
  },
};

const ledgerStorage =
  typeof window === "undefined"
    ? inMemoryLedgerStorage
    : persistentLedgerStorage;

let resolveHydration!: () => void;
const hydrationPromise = new Promise<void>((resolve) => {
  resolveHydration = resolve;
});

export function waitForModelUsageLedgerHydration(): Promise<void> {
  return hydrationPromise;
}

/**
 * Long-lived, idempotent aggregates for delegated and auxiliary model usage.
 * The task journal remains bounded for UI history; this ledger survives its pruning.
 * Only provider-reported counters and opaque operation IDs are persisted.
 */
export const useModelUsageLedgerStore = create<ModelUsageLedgerState>()(
  persist(
    (set, get) => ({
      ...sanitizePersistedModelUsageLedger(undefined),
      _hasHydrated: false,

      recordAuxiliaryUsage: (operationId, usage) => {
        const state = get();
        const safeId = safeTaskId(operationId);
        const safeUsage = sanitizeModelUsageTotals(usage);
        if (
          !state._hasHydrated ||
          !safeId ||
          !safeUsage ||
          safeUsage.requests === 0 ||
          state.recordedAuxiliaryUsageIds.includes(safeId)
        ) return;
        set((current) => {
          if (current.recordedAuxiliaryUsageIds.includes(safeId)) return current;
          return {
            auxiliaryTotals: addTotals(current.auxiliaryTotals, safeUsage),
            recordedAuxiliaryUsageIds: [
              ...current.recordedAuxiliaryUsageIds, safeId,
            ].slice(-MAX_RECORDED_USAGE_OPERATIONS),
          };
        });
      },

      recordSubagentUsage: (taskId, usage) => {
        const state = get();
        const safeId = safeTaskId(taskId);
        const safeUsage = sanitizeModelUsageTotals(usage);
        if (
          !state._hasHydrated ||
          !safeId ||
          !safeUsage ||
          safeUsage.requests === 0 ||
          state.recordedSubagentTaskIds.includes(safeId)
        ) return;

        set((current) => {
          if (current.recordedSubagentTaskIds.includes(safeId)) return current;
          return {
            subagentTotals: addTotals(current.subagentTotals, safeUsage),
            recordedSubagentTaskIds: [
              ...current.recordedSubagentTaskIds,
              safeId,
            ].slice(-MAX_RECORDED_USAGE_OPERATIONS),
          };
        });
      },
    }),
    {
      name: "nova-model-usage-ledger",
      version: 1,
      storage: createJSONStorage(() => ledgerStorage),
      partialize: (state) => ({
        subagentTotals: state.subagentTotals,
        recordedSubagentTaskIds: state.recordedSubagentTaskIds,
        auxiliaryTotals: state.auxiliaryTotals,
        recordedAuxiliaryUsageIds: state.recordedAuxiliaryUsageIds,
      }),
      merge: (persisted, current) => ({
        ...current,
        ...sanitizePersistedModelUsageLedger(persisted),
      }),
      onRehydrateStorage: () => () => {
        useModelUsageLedgerStore.setState({ _hasHydrated: true });
        resolveHydration();
      },
    },
  ),
);
