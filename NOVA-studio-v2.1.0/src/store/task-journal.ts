import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import localforage from "localforage";
import { createLocalforageStorage } from "./utils/localforage-storage";
import { runMigrations, type MigrationStep } from "./utils/migrate";

export type JournalTaskKind = "conversation" | "subagent";
export type JournalTaskStatus =
  | "running" | "completed" | "failed" | "aborted" | "interrupted" | "needs_attention";
export type JournalTaskPhase =
  | "preparing" | "planning" | "executing" | "waiting_for_user"
  | "waiting_for_approval" | "verifying" | "finalizing";
export type JournalEventKind =
  | "started" | "resumed" | "phase_changed" | "model_selected"
  | "tool_started" | "tool_completed" | "project_changed"
  | "verification_started" | "verification_passed" | "verification_failed"
  | "retry" | "completed" | "failed" | "aborted" | "interrupted" | "needs_attention";

export interface JournalTaskEvent {
  id: string;
  at: number;
  kind: JournalEventKind;
  phase?: JournalTaskPhase;
  toolName?: string;
  success?: boolean;
}

export interface JournalTask {
  id: string;
  conversationId: string;
  kind: JournalTaskKind;
  parentTaskId?: string;
  externalId?: string;
  status: JournalTaskStatus;
  phase: JournalTaskPhase;
  currentTool?: string;
  startedAt: number;
  updatedAt: number;
  finishedAt?: number;
  events: JournalTaskEvent[];
}

export interface StartJournalTaskInput {
  id: string;
  conversationId: string;
  kind: JournalTaskKind;
  parentTaskId?: string;
  externalId?: string;
}

type TaskEventInput = Omit<JournalTaskEvent, "id" | "at">;

const JOURNAL_STORE_VERSION = 1;
const MAX_TASKS = 160;
const MAX_EVENTS_PER_TASK = 120;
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

function appendEvent(task: JournalTask, input: TaskEventInput, now: number): JournalTaskEvent[] {
  const toolName =
    input.toolName && /^[a-zA-Z0-9_.:/-]{1,80}$/.test(input.toolName)
      ? input.toolName
      : undefined;
  const event: JournalTaskEvent = {
    id: crypto.randomUUID(),
    at: now,
    kind: input.kind,
    ...(input.phase ? { phase: input.phase } : {}),
    ...(toolName ? { toolName } : {}),
    ...(input.success !== undefined ? { success: input.success } : {}),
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

interface TaskJournalState {
  tasks: Record<string, JournalTask>;
  _hasHydrated: boolean;
  startTask: (input: StartJournalTaskInput) => void;
  resumeTask: (input: StartJournalTaskInput) => void;
  setPhase: (id: string, phase: JournalTaskPhase) => void;
  recordEvent: (id: string, event: TaskEventInput) => void;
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
        const task: JournalTask = {
          ...input,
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
        const resumed: JournalTask = {
          ...existing,
          conversationId: input.conversationId,
          kind: input.kind,
          parentTaskId: input.parentTaskId ?? existing.parentTaskId,
          externalId: input.externalId ?? existing.externalId,
          status: "running",
          updatedAt: now,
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
        const safeToolName =
          event.toolName && /^[a-zA-Z0-9_.:/-]{1,80}$/.test(event.toolName)
            ? event.toolName
            : undefined;
        const normalizedEvent = { ...event, toolName: safeToolName };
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
          const recovered = interruptRunningTasks(state.tasks);
          if (recovered !== state.tasks) useTaskJournalStore.setState({ tasks: trimTasks(recovered) });
        }
        useTaskJournalStore.setState({ _hasHydrated: true });
        resolveHydration();
      },
    },
  ),
);
