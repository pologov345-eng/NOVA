import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import localforage from "localforage";
import { createLocalforageStorage } from "./utils/localforage-storage";
import { runMigrations, type MigrationStep } from "./utils/migrate";
import {
  sanitizeModelUsageTotals,
  type ModelUsageTotals,
} from "../lib/ai/model-usage";

export type JournalTaskKind = "conversation" | "subagent";
export type JournalTaskStatus =
  | "running" | "completed" | "failed" | "aborted" | "interrupted" | "needs_attention";
export type JournalTaskPhase =
  | "preparing" | "planning" | "executing" | "waiting_for_user"
  | "waiting_for_approval" | "verifying" | "finalizing";
export type JournalEventKind =
  | "started" | "resumed" | "phase_changed" | "model_selected"
  | "tool_started" | "tool_completed" | "project_changed"
  | "verification_started" | "verification_completed" | "verification_passed" | "verification_failed"
  | "snapshot_saved" | "retry" | "completed" | "failed" | "aborted" | "interrupted" | "needs_attention";

export interface JournalTaskEvent {
  id: string;
  at: number;
  kind: JournalEventKind;
  phase?: JournalTaskPhase;
  toolName?: string;
  success?: boolean;
  snapshotId?: string;
}

export interface JournalTask {
  id: string;
  conversationId: string;
  kind: JournalTaskKind;
  label?: string;
  parentTaskId?: string;
  externalId?: string;
  continuedFromTaskId?: string;
  status: JournalTaskStatus;
  phase: JournalTaskPhase;
  currentTool?: string;
  lastSnapshotId?: string;
  /** Aggregate provider-reported token usage for delegated subagents only. */
  usage?: ModelUsageTotals;
  startedAt: number;
  updatedAt: number;
  finishedAt?: number;
  events: JournalTaskEvent[];
}

export interface StartJournalTaskInput {
  id: string;
  conversationId: string;
  kind: JournalTaskKind;
  label?: string;
  parentTaskId?: string;
  externalId?: string;
  continuedFromTaskId?: string;
}

type TaskEventInput = Omit<JournalTaskEvent, "id" | "at">;

const JOURNAL_STORE_VERSION = 1;
const MAX_TASKS = 160;
const MAX_EVENTS_PER_TASK = 120;

const JOURNAL_STATUSES = new Set<JournalTaskStatus>([
  "running", "completed", "failed", "aborted", "interrupted", "needs_attention",
]);
const JOURNAL_PHASES = new Set<JournalTaskPhase>([
  "preparing", "planning", "executing", "waiting_for_user",
  "waiting_for_approval", "verifying", "finalizing",
]);
const JOURNAL_EVENT_KINDS = new Set<JournalEventKind>([
  "started", "resumed", "phase_changed", "model_selected", "tool_started",
  "tool_completed", "project_changed", "snapshot_saved", "verification_started", "verification_completed", "verification_passed",
  "verification_failed", "retry", "completed", "failed", "aborted",
  "interrupted", "needs_attention",
]);
const migrations: MigrationStep[] = [];
function createMemoryJournalStorage() {
  const values = new Map<string, string>();
  return {
    getItem: async (key: string) => values.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      values.set(key, value);
    },
    removeItem: async (key: string) => {
      values.delete(key);
    },
  };
}

const journalStorage =
  import.meta.env.MODE === "test"
    ? createMemoryJournalStorage()
    : createLocalforageStorage(
        localforage.createInstance({ name: "nova-task-journal" }),
      );
const terminalStatuses = new Set<JournalTaskStatus>([
  "completed", "failed", "aborted", "interrupted", "needs_attention",
]);

let resolveHydration!: () => void;
const hydrationComplete = new Promise<void>((resolve) => {
  resolveHydration = resolve;
});

export function waitForTaskJournalHydration(): Promise<void> {
  return useTaskJournalStore.getState()._hasHydrated
    ? Promise.resolve()
    : hydrationComplete;
}

function sanitizeTaskLabel(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const label = value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  return label || undefined;
}

function sanitizeToolName(value: unknown): string | undefined {
  return typeof value === "string" && /^[a-zA-Z0-9_.:/-]{1,80}$/.test(value)
    ? value
    : undefined;
}

function appendEvent(task: JournalTask, input: TaskEventInput, now: number): JournalTaskEvent[] {
  const toolName = sanitizeToolName(input.toolName);
  const snapshotId = safeStoredIdentifier(input.snapshotId);
  const event: JournalTaskEvent = {
    id: crypto.randomUUID(),
    at: now,
    kind: input.kind,
    ...(input.phase ? { phase: input.phase } : {}),
    ...(toolName ? { toolName } : {}),
    ...(input.success !== undefined ? { success: input.success } : {}),
    ...(snapshotId ? { snapshotId } : {}),
  };
  return [...task.events, event].slice(-MAX_EVENTS_PER_TASK);
}

export function interruptRunningTasks(
  tasks: Record<string, JournalTask>,
  now = Date.now(),
): Record<string, JournalTask> {
  let changed = false;
  const next = Object.fromEntries(
    Object.entries(tasks).map(([id, task]) => {
      if (task.status !== "running") return [id, task];
      changed = true;
      return [id, {
        ...task,
        status: "interrupted" as const,
        currentTool: undefined,
        updatedAt: now,
        finishedAt: now,
        events: appendEvent(task, { kind: "interrupted" }, now),
      }];
    }),
  );
  return changed ? next : tasks;
}

function trimTasks(tasks: Record<string, JournalTask>): Record<string, JournalTask> {
  const entries = Object.entries(tasks);
  if (entries.length <= MAX_TASKS) return tasks;
  entries.sort((a, b) => {
    const activeA = a[1].status === "running" ? 1 : 0;
    const activeB = b[1].status === "running" ? 1 : 0;
    return activeB - activeA || b[1].updatedAt - a[1].updatedAt;
  });
  return Object.fromEntries(entries.slice(0, MAX_TASKS));
}

function finiteTimestamp(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : fallback;
}

function safeStoredIdentifier(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 256);
  return normalized || undefined;
}

function sanitizePersistedEvent(value: unknown, taskId: string, index: number, fallbackTime: number): JournalTaskEvent | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const event = value as Record<string, unknown>;
  if (typeof event.kind !== "string" || !JOURNAL_EVENT_KINDS.has(event.kind as JournalEventKind)) return null;
  const id = safeStoredIdentifier(event.id) ?? `${taskId}:event:${index}`;
  const phase = typeof event.phase === "string" && JOURNAL_PHASES.has(event.phase as JournalTaskPhase)
    ? event.phase as JournalTaskPhase
    : undefined;
  const toolName = sanitizeToolName(event.toolName);
  const snapshotId = safeStoredIdentifier(event.snapshotId);
  return {
    id,
    at: finiteTimestamp(event.at, fallbackTime),
    kind: event.kind as JournalEventKind,
    ...(phase ? { phase } : {}),
    ...(toolName ? { toolName } : {}),
    ...(typeof event.success === "boolean" ? { success: event.success } : {}),
    ...(snapshotId ? { snapshotId } : {}),
  };
}

export function sanitizePersistedTasks(value: unknown): Record<string, JournalTask> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const result: Record<string, JournalTask> = {};
  const entries = Object.entries(value as Record<string, unknown>).slice(-MAX_TASKS * 4);

  for (const [fallbackId, candidate] of entries) {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) continue;
    const raw = candidate as Record<string, unknown>;
    const id = safeStoredIdentifier(raw.id) ?? safeStoredIdentifier(fallbackId);
    const conversationId = safeStoredIdentifier(raw.conversationId);
    if (!id || !conversationId) continue;
    if (raw.kind !== "conversation" && raw.kind !== "subagent") continue;
    if (typeof raw.status !== "string" || !JOURNAL_STATUSES.has(raw.status as JournalTaskStatus)) continue;
    if (typeof raw.phase !== "string" || !JOURNAL_PHASES.has(raw.phase as JournalTaskPhase)) continue;

    const startedAt = finiteTimestamp(raw.startedAt, Date.now());
    const updatedAt = finiteTimestamp(raw.updatedAt, startedAt);
    const events = Array.isArray(raw.events)
      ? raw.events.slice(-MAX_EVENTS_PER_TASK)
          .map((event, index) => sanitizePersistedEvent(event, id, index, updatedAt))
          .filter((event): event is JournalTaskEvent => event !== null)
      : [];
    const label = sanitizeTaskLabel(raw.label);
    const parentTaskId = safeStoredIdentifier(raw.parentTaskId);
    const externalId = safeStoredIdentifier(raw.externalId);
    const continuedFromTaskId = safeStoredIdentifier(raw.continuedFromTaskId);
    const currentTool = sanitizeToolName(raw.currentTool);
    const lastSnapshotId = safeStoredIdentifier(raw.lastSnapshotId);
    const usage = raw.kind === "subagent"
      ? sanitizeModelUsageTotals(raw.usage)
      : undefined;
    const finishedAt = raw.finishedAt === undefined
      ? undefined
      : finiteTimestamp(raw.finishedAt, updatedAt);

    result[id] = {
      id,
      conversationId,
      kind: raw.kind,
      ...(label ? { label } : {}),
      ...(parentTaskId ? { parentTaskId } : {}),
      ...(externalId ? { externalId } : {}),
      ...(continuedFromTaskId ? { continuedFromTaskId } : {}),
      status: raw.status as JournalTaskStatus,
      phase: raw.phase as JournalTaskPhase,
      ...(currentTool ? { currentTool } : {}),
      ...(lastSnapshotId ? { lastSnapshotId } : {}),
      ...(usage ? { usage } : {}),
      startedAt,
      updatedAt,
      ...(finishedAt !== undefined ? { finishedAt } : {}),
      events,
    };
  }

  return trimTasks(result);
}

interface TaskJournalState {
  tasks: Record<string, JournalTask>;
  _hasHydrated: boolean;
  startTask: (input: StartJournalTaskInput) => void;
  resumeTask: (input: StartJournalTaskInput) => void;
  setPhase: (id: string, phase: JournalTaskPhase) => void;
  recordEvent: (id: string, event: TaskEventInput) => void;
  recordSnapshot: (id: string, snapshotId: string) => void;
  recordUsage: (id: string, usage: ModelUsageTotals) => void;
  finishTask: (id: string, status: Exclude<JournalTaskStatus, "running">) => void;
  interruptIfRunning: (id: string) => void;
  getTasksForConversation: (conversationId: string) => JournalTask[];
}

export const useTaskJournalStore = create<TaskJournalState>()(
  persist(
    (set, get) => ({
      tasks: {},
      _hasHydrated: false,

      startTask: (input) => {
        if (get().tasks[input.id]?.status === "running") return;
        const now = Date.now();
        const label = sanitizeTaskLabel(input.label);
        const task: JournalTask = {
          id: input.id,
          conversationId: input.conversationId,
          kind: input.kind,
          ...(label ? { label } : {}),
          ...(input.parentTaskId ? { parentTaskId: input.parentTaskId } : {}),
          ...(input.externalId ? { externalId: input.externalId } : {}),
          ...(safeStoredIdentifier(input.continuedFromTaskId)
            ? { continuedFromTaskId: safeStoredIdentifier(input.continuedFromTaskId)! }
            : {}),
          status: "running",
          phase: "preparing",
          startedAt: now,
          updatedAt: now,
          events: [],
        };
        task.events = appendEvent(task, { kind: "started" }, now);
        set((state) => ({ tasks: trimTasks({ ...state.tasks, [input.id]: task }) }));
      },

      resumeTask: (input) => {
        const existing = get().tasks[input.id];
        if (!existing) {
          get().startTask(input);
          return;
        }
        if (existing.status === "running") return;
        if (terminalStatuses.has(existing.status) && existing.status !== "interrupted") return;
        const now = Date.now();
        const label = sanitizeTaskLabel(input.label) ?? sanitizeTaskLabel(existing.label);
        const parentTaskId = input.parentTaskId ?? existing.parentTaskId;
        const externalId = input.externalId ?? existing.externalId;
        const continuedFromTaskId =
          safeStoredIdentifier(input.continuedFromTaskId) ??
          safeStoredIdentifier(existing.continuedFromTaskId);
        const resumed: JournalTask = {
          id: existing.id,
          conversationId: input.conversationId,
          kind: input.kind,
          ...(label ? { label } : {}),
          ...(parentTaskId ? { parentTaskId } : {}),
          ...(externalId ? { externalId } : {}),
          ...(continuedFromTaskId ? { continuedFromTaskId } : {}),
          ...(safeStoredIdentifier(existing.lastSnapshotId)
            ? { lastSnapshotId: safeStoredIdentifier(existing.lastSnapshotId)! }
            : {}),
          status: "running",
          phase: existing.phase,
          updatedAt: now,
          startedAt: existing.startedAt,
          finishedAt: undefined,
          currentTool: undefined,
          events: appendEvent(existing, { kind: "resumed" }, now),
        };
        set((state) => ({ tasks: { ...state.tasks, [input.id]: resumed } }));
      },

      setPhase: (id, phase) => {
        const current = get().tasks[id];
        if (!current || current.status !== "running" || current.phase === phase) return;
        const now = Date.now();
        const updated: JournalTask = {
          ...current,
          phase,
          currentTool: phase === "executing" || phase === "verifying" ? current.currentTool : undefined,
          updatedAt: now,
          events: appendEvent(current, { kind: "phase_changed", phase }, now),
        };
        set((state) => ({ tasks: { ...state.tasks, [id]: updated } }));
      },

      recordEvent: (id, event) => {
        const current = get().tasks[id];
        if (!current || current.status !== "running") return;
        const now = Date.now();
        const safeToolName = sanitizeToolName(event.toolName);
        const normalizedEvent: TaskEventInput = {
          kind: event.kind,
          ...(event.phase ? { phase: event.phase } : {}),
          ...(safeToolName ? { toolName: safeToolName } : {}),
          ...(event.success !== undefined ? { success: event.success } : {}),
          ...(safeStoredIdentifier(event.snapshotId)
            ? { snapshotId: safeStoredIdentifier(event.snapshotId)! }
            : {}),
        };
        const updated: JournalTask = {
          ...current,
          currentTool:
            event.kind === "tool_started" ? safeToolName
              : event.kind === "tool_completed" ? undefined
                : current.currentTool,
          updatedAt: now,
          events: appendEvent(current, normalizedEvent, now),
        };
        set((state) => ({ tasks: { ...state.tasks, [id]: updated } }));
      },

      recordSnapshot: (id, snapshotId) => {
        const current = get().tasks[id];
        const safeSnapshotId = safeStoredIdentifier(snapshotId);
        if (!current || current.status !== "running" || !safeSnapshotId ||
          current.lastSnapshotId === safeSnapshotId) return;
        const now = Date.now();
        const updated: JournalTask = {
          ...current,
          lastSnapshotId: safeSnapshotId,
          updatedAt: now,
          events: appendEvent(current, {
            kind: "snapshot_saved",
            snapshotId: safeSnapshotId,
          }, now),
        };
        set((state) => ({ tasks: { ...state.tasks, [id]: updated } }));
      },

      recordUsage: (id, usage) => {
        const current = get().tasks[id];
        const safeUsage = sanitizeModelUsageTotals(usage);
        if (
          !current ||
          current.kind !== "subagent" ||
          !safeUsage ||
          safeUsage.requests === 0
        ) return;
        const updated: JournalTask = {
          ...current,
          usage: safeUsage,
          updatedAt: Date.now(),
        };
        set((state) => ({ tasks: { ...state.tasks, [id]: updated } }));
      },

      finishTask: (id, status) => {
        const current = get().tasks[id];
        if (!current || current.status !== "running") return;
        const now = Date.now();
        const updated: JournalTask = {
          ...current,
          status,
          currentTool: undefined,
          updatedAt: now,
          finishedAt: now,
          events: appendEvent(current, { kind: status }, now),
        };
        set((state) => ({ tasks: { ...state.tasks, [id]: updated } }));
      },

      interruptIfRunning: (id) => {
        const current = get().tasks[id];
        if (!current || current.status !== "running") return;
        const next = interruptRunningTasks({ [id]: current });
        set((state) => ({ tasks: { ...state.tasks, ...next } }));
      },

      getTasksForConversation: (conversationId) =>
        Object.values(get().tasks)
          .filter((task) => task.conversationId === conversationId)
          .sort((a, b) => b.updatedAt - a.updatedAt),
    }),
    {
      name: "nova-task-journal",
      version: JOURNAL_STORE_VERSION,
      storage: createJSONStorage(() => journalStorage),
      partialize: (state) => ({ tasks: state.tasks }),
      migrate: (persisted, version) =>
        runMigrations(migrations, persisted, version, JOURNAL_STORE_VERSION),
      onRehydrateStorage: () => (state) => {
        if (state) {
          const sanitized = sanitizePersistedTasks(state.tasks);
          const recovered = interruptRunningTasks(sanitized);
          useTaskJournalStore.setState({ tasks: recovered });
        }
        useTaskJournalStore.setState({ _hasHydrated: true });
        resolveHydration();
      },
    },
  ),
);
