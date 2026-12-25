import { beforeEach, describe, expect, it } from "vitest";

import {
  interruptRunningTasks,
  sanitizePersistedTasks,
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

  it("stores only allow-listed task metadata and sanitizes labels and tool names", () => {
    const store = useTaskJournalStore.getState();
    store.startTask({
      id: "task-safe",
      conversationId: "conversation-1",
      kind: "subagent",
      label: "  code-explorer\n agent  ",
      prompt: "PRIVATE PROMPT",
    } as import("./task-journal").StartJournalTaskInput & { prompt: string });
    store.recordEvent("task-safe", {
      kind: "tool_started",
      toolName: "../private prompt",
      secret: "PRIVATE SECRET",
    } as any);

    const task = useTaskJournalStore.getState().tasks["task-safe"];
    expect(task.label).toBe("code-explorer agent");
    expect(task.currentTool).toBeUndefined();
    expect(JSON.stringify(task)).not.toContain("PRIVATE");
    expect(JSON.stringify(task)).not.toContain("prompt");
  });

  it("drops unknown fields and malformed entries while hydrating local history", () => {
    const sanitized = sanitizePersistedTasks({
      good: {
        id: "task-good",
        conversationId: "conversation-1",
        kind: "conversation",
        status: "completed",
        phase: "finalizing",
        startedAt: 1,
        updatedAt: 2,
        finishedAt: 2,
        lastSnapshotId: "snapshot-validated",
        continuedFromTaskId: "previous-task",
        prompt: "PRIVATE PROMPT",
        apiKey: "PRIVATE KEY",
        events: [{
          id: "event-good",
          at: 2,
          kind: "tool_completed",
          toolName: "run_tests",
          success: true,
          output: "PRIVATE OUTPUT",
        }],
      },
      subagent: {
        id: "task-subagent",
        conversationId: "conversation-1",
        kind: "subagent",
        status: "completed",
        phase: "finalizing",
        startedAt: 1,
        updatedAt: 2,
        usage: {
          requests: 2,
          apiRequests: 1,
          localCliRequests: 1,
          inputTokens: 90,
          outputTokens: 10,
          totalTokens: 100,
          cachedInputTokens: 5,
          reasoningTokens: 3,
          apiKey: "PRIVATE API KEY",
        },
        events: [],
      },
      malformed: {
        id: "bad",
        conversationId: "conversation-1",
        kind: "conversation",
        status: "invented",
        phase: "executing",
        startedAt: 1,
        updatedAt: 2,
        events: [],
      },
      broken: null,
    });

    expect(Object.keys(sanitized)).toEqual(["task-good", "task-subagent"]);
    expect(sanitized["task-good"].lastSnapshotId).toBe("snapshot-validated");
    expect(sanitized["task-subagent"].usage).toEqual({
      requests: 2,
      apiRequests: 1,
      localCliRequests: 1,
      inputTokens: 90,
      outputTokens: 10,
      totalTokens: 100,
      cachedInputTokens: 5,
      reasoningTokens: 3,
    });
    expect(sanitized["task-good"].continuedFromTaskId).toBe("previous-task");
    expect(sanitized["task-good"].events[0]).toMatchObject({
      kind: "tool_completed",
      toolName: "run_tests",
      success: true,
    });
    expect(JSON.stringify(sanitized)).not.toContain("PRIVATE");
    expect(JSON.stringify(sanitized)).not.toContain("prompt");
  });

  it("bounds the event history without losing the latest state", () => {
    const store = useTaskJournalStore.getState();
    store.startTask({ id: "task-bounded", conversationId: "conversation-1", kind: "conversation" });
    for (let index = 0; index < 140; index += 1) {
      store.recordEvent("task-bounded", { kind: "retry" });
    }
    const task = useTaskJournalStore.getState().tasks["task-bounded"];
    expect(task.events).toHaveLength(120);
    expect(task.events.at(-1)?.kind).toBe("retry");
  });

  it("records verification completion as a distinct event", () => {
    const store = useTaskJournalStore.getState();
    store.startTask({
      id: "task-verification",
      conversationId: "conversation-1",
      kind: "conversation",
    });
    store.setPhase("task-verification", "verifying");
    store.recordEvent("task-verification", { kind: "verification_started" });
    store.recordEvent("task-verification", { kind: "verification_completed" });
    store.finishTask("task-verification", "completed");

    const task = useTaskJournalStore.getState().tasks["task-verification"];
    expect(task.status).toBe("completed");
    expect(task.events.map((event) => event.kind)).toContain("verification_completed");
    expect(task.events.map((event) => event.kind)).not.toContain("verification_passed");
  });

  it("records the parent when a new continuation task is started", () => {
    const store = useTaskJournalStore.getState();
    store.startTask({
      id: "task-child",
      conversationId: "conversation-1",
      kind: "conversation",
      continuedFromTaskId: "task-parent",
    });
    const task = useTaskJournalStore.getState().tasks["task-child"];
    expect(task.continuedFromTaskId).toBe("task-parent");
    expect(task.id).not.toBe(task.continuedFromTaskId);
  });

  it("stores delegated model usage after the child task has reached a terminal state", () => {
    const store = useTaskJournalStore.getState();
    store.startTask({
      id: "task-subagent-usage",
      conversationId: "conversation-1",
      kind: "subagent",
      label: "code-explorer",
    });
    store.finishTask("task-subagent-usage", "completed");
    store.recordUsage("task-subagent-usage", {
      requests: 2,
      apiRequests: 1,
      localCliRequests: 1,
      inputTokens: 80,
      outputTokens: 20,
      totalTokens: 100,
      cachedInputTokens: 10,
      reasoningTokens: 4,
    });

    expect(useTaskJournalStore.getState().tasks["task-subagent-usage"]).toMatchObject({
      kind: "subagent",
      status: "completed",
      usage: {
        requests: 2,
        apiRequests: 1,
        localCliRequests: 1,
        inputTokens: 80,
        outputTokens: 20,
        totalTokens: 100,
        cachedInputTokens: 10,
        reasoningTokens: 4,
      },
    });

    store.startTask({
      id: "task-root-usage",
      conversationId: "conversation-1",
      kind: "conversation",
    });
    store.recordUsage("task-root-usage", {
      requests: 99,
      apiRequests: 99,
      localCliRequests: 0,
      inputTokens: 999,
      outputTokens: 999,
      totalTokens: 1998,
      cachedInputTokens: 0,
      reasoningTokens: 0,
    });
    expect(useTaskJournalStore.getState().tasks["task-root-usage"].usage).toBeUndefined();
  });

  it("preserves the latest verified snapshot reference when a task is resumed", () => {
    const store = useTaskJournalStore.getState();
    store.startTask({
      id: "task-resume-snapshot",
      conversationId: "conversation-1",
      kind: "conversation",
    });
    store.recordSnapshot("task-resume-snapshot", "snapshot-verified");
    store.finishTask("task-resume-snapshot", "interrupted");

    store.resumeTask({
      id: "task-resume-snapshot",
      conversationId: "conversation-1",
      kind: "conversation",
    });

    const task = useTaskJournalStore.getState().tasks["task-resume-snapshot"];
    expect(task.status).toBe("running");
    expect(task.lastSnapshotId).toBe("snapshot-verified");
    expect(task.events.map((event) => event.kind)).toContain("snapshot_saved");
    expect(task.events.at(-1)?.kind).toBe("resumed");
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
