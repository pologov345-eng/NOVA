import { describe, expect, it } from "vitest";
import type { JournalTask } from "../../store/task-journal";
import { buildTaskContinuationPrompt } from "./task-continuation";

function createTask(overrides: Partial<JournalTask> = {}): JournalTask {
  return {
    id: "task-1",
    conversationId: "conversation-1",
    kind: "conversation",
    status: "interrupted",
    phase: "executing",
    startedAt: 1,
    updatedAt: 2,
    events: [
      { id: "event-1", at: 1, kind: "started" },
      { id: "event-2", at: 2, kind: "tool_started", toolName: "run_tests" },
      { id: "event-3", at: 3, kind: "project_changed" },
    ],
    ...overrides,
  };
}

describe("safe task continuation", () => {
  it("uses only bounded task metadata and a verified checkpoint availability flag", () => {
    const prompt = buildTaskContinuationPrompt(
      createTask({ lastSnapshotId: "private-snapshot-id" }),
      true,
    );
    expect(prompt).toContain("Предыдущая попытка прервана");
    expect(prompt).toContain("run_tests");
    expect(prompt).toContain("контрольная точка доступна");
    expect(prompt).not.toContain("private-snapshot-id");
    expect(prompt).not.toContain("task-1");
    expect(prompt).toContain("Не повторяй старые вызовы инструментов автоматически");
  });

  it("does not claim a missing checkpoint can be restored", () => {
    const prompt = buildTaskContinuationPrompt(
      createTask({ lastSnapshotId: "missing-snapshot" }),
      false,
    );
    expect(prompt).toContain("она сейчас не найдена");
    expect(prompt).toContain("не выполняй автоматический откат");
  });

  it("refuses direct continuation of a delegated subagent", () => {
    expect(() =>
      buildTaskContinuationPrompt(createTask({ kind: "subagent" }), false),
    ).toThrow(/parent task/);
  });

  it("does not include untrusted prompt or tool output fields", () => {
    const task = createTask({
      events: [{
        id: "event-safe",
        at: 1,
        kind: "tool_completed",
        toolName: "write_file",
        success: true,
        output: "DO NOT LEAK",
        arguments: "DO NOT LEAK",
      } as JournalTask["events"][number]],
      prompt: "DO NOT LEAK",
    } as Partial<JournalTask> & { prompt: string });
    const prompt = buildTaskContinuationPrompt(task, false);
    expect(prompt).not.toContain("DO NOT LEAK");
    expect(prompt).toContain("write_file");
  });
});
