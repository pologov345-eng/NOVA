import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("localforage", () => {
  const databases = new Map<string, Map<string, unknown>>();
  return {
    default: {
      createInstance: ({ name }: { name: string }) => {
        let database = databases.get(name);
        if (!database) {
          database = new Map<string, unknown>();
          databases.set(name, database);
        }
        return {
          getItem: async (key: string) => database!.get(key) ?? null,
          setItem: async (key: string, value: unknown) => {
            database!.set(key, value);
            return value;
          },
          removeItem: async (key: string) => {
            database!.delete(key);
          },
        };
      },
    },
  };
});
import {
  interruptRunningTasks,
  useTaskJournalStore,
  waitForTaskJournalHydration,
  type JournalTask,
} from "./task-journal";

describe("persistent task journal", () => {
  beforeEach(async () => {
    await waitForTaskJournalHydration();
    useTaskJournalStore.setState({ tasks: {}, _hasHydrated: true });
  });

  it("records phases and tool outcomes without storing prompt or tool content", () => {
    const store = useTaskJournalStore.getState();
    store.startTask({ id: "task-1", conversationId: "conversation-1", kind: "conversation" });
    store.setPhase("task-1", "planning");
    store.setPhase("task-1", "executing");
    store.recordEvent("task-1", { kind: "tool_started", toolName: "read_files" });
    store.recordEvent("task-1", { kind: "tool_completed", toolName: "read_files", success: true });

    const task = useTaskJournalStore.getState().tasks["task-1"];
    expect(task).toMatchObject({ conversationId: "conversation-1", status: "running", phase: "executing" });
    expect(task.events.map((event) => event.kind)).toEqual([
      "started", "phase_changed", "phase_changed", "tool_started", "tool_completed",
    ]);
    expect(JSON.stringify(task)).not.toContain("prompt");
    expect(JSON.stringify(task)).not.toContain("tool output");
  });

  it("rejects late updates after terminal completion", () => {
    const store = useTaskJournalStore.getState();
    store.startTask({ id: "task-2", conversationId: "conversation-1", kind: "conversation" });
    store.finishTask("task-2", "completed");
    const finished = useTaskJournalStore.getState().tasks["task-2"];
    store.recordEvent("task-2", { kind: "tool_started", toolName: "write_file" });
    store.setPhase("task-2", "verifying");
    store.finishTask("task-2", "failed");
    expect(useTaskJournalStore.getState().tasks["task-2"]).toBe(finished);
    expect(finished.status).toBe("completed");
  });

  it("marks unfinished work interrupted and preserves terminal evidence", () => {
    const now = 123456;
    const running: JournalTask = {
      id: "running",
      conversationId: "conversation-1",
      kind: "conversation",
      status: "running",
      phase: "executing",
      currentTool: "read_files",
      startedAt: 1,
      updatedAt: 2,
      events: [],
    };
    const completed: JournalTask = {
      ...running,
      id: "completed",
      status: "completed",
      finishedAt: 2,
      currentTool: undefined,
    };
    const recovered = interruptRunningTasks({ running, completed }, now);
    expect(recovered.running).toMatchObject({ status: "interrupted", finishedAt: now, updatedAt: now });
    expect(recovered.running.currentTool).toBeUndefined();
    expect(recovered.running.events.at(-1)?.kind).toBe("interrupted");
    expect(recovered.completed).toBe(completed);
  });

  it("resumes an interrupted task without discarding previous events", () => {
    const store = useTaskJournalStore.getState();
    store.startTask({ id: "task-3", conversationId: "conversation-1", kind: "conversation" });
    store.finishTask("task-3", "interrupted");
    const previousCount = useTaskJournalStore.getState().tasks["task-3"].events.length;
    store.resumeTask({ id: "task-3", conversationId: "conversation-1", kind: "conversation" });
    const resumed = useTaskJournalStore.getState().tasks["task-3"];
    expect(resumed.status).toBe("running");
    expect(resumed.events).toHaveLength(previousCount + 1);
    expect(resumed.events.at(-1)?.kind).toBe("resumed");
  });
});
