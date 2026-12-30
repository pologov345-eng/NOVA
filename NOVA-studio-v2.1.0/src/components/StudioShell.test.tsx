// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useEffect, type ReactNode } from "react";
import type { Conversation } from "../types";
import { useModelUsageLedgerStore, waitForModelUsageLedgerHydration } from "../store/model-usage-ledger";
import { useTaskJournalStore, waitForTaskJournalHydration, type JournalTask } from "../store/task-journal";
import { StudioShell } from "./StudioShell";

vi.mock("./mcp/McpPanel", () => ({
  McpPanel: ({ open }: { open: boolean }) =>
    open ? <div data-testid="mcp-management-panel">MCP management</div> : null,
}));
vi.mock("./skills/SkillsPanel", () => ({
  SkillsPanel: ({ open }: { open: boolean }) =>
    open ? <div data-testid="skills-management-panel">Skills management</div> : null,
}));

const savedProject = {
  id: "saved-project",
  title: "Сохранённый проект",
  messages: [{ role: "user", content: "Продолжи разработку проекта" }],
  files: {},
  assets: {},
  template: "vite-react-ts",
  isProjectInitialized: false,
  createdAt: 1,
  updatedAt: 2,
} as Conversation;

function renderShell(
  activeId: string | null,
  conversations: Record<string, Conversation>,
  chat: ReactNode = <div>Полноэкранный чат</div>,
  onStartWorkTask: (prompt: string) => Promise<void> = vi.fn().mockResolvedValue(undefined),
  isGenerating = false,
  onContinueTask?: (task: JournalTask) => Promise<void>,
) {
  return render(
    <StudioShell
      activeId={activeId}
      conversations={conversations}
      onCreateProject={() => "new-project"}
      onOpenProject={vi.fn()}
      onOpenSettings={vi.fn()}
      onStartWorkTask={onStartWorkTask}
      onContinueTask={onContinueTask}
      isGenerating={isGenerating}
      chat={chat}
      work={<div>Рабочее пространство проекта</div>}
    />,
  );
}

describe("StudioShell chat-first workspace", () => {
  beforeEach(async () => {
    await Promise.all([
      waitForTaskJournalHydration(),
      waitForModelUsageLedgerHydration(),
    ]);
    useTaskJournalStore.setState({ tasks: {}, _hasHydrated: true });
    useModelUsageLedgerStore.setState({
      subagentTotals: {
        requests: 0,
        apiRequests: 0,
        localCliRequests: 0,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        cachedInputTokens: 0,
        reasoningTokens: 0,
      },
      recordedSubagentTaskIds: [],
      _hasHydrated: true,
    });
  });

  it("opens a restored project in chat mode after conversation hydration", async () => {
    const view = renderShell(null, {});
    expect(screen.getByRole("heading", { name: "Главная" })).toBeVisible();
    expect(screen.getByRole("button", { name: /^Создать проект/ })).toBeVisible();

    view.rerender(
      <StudioShell
        activeId={savedProject.id}
        conversations={{ [savedProject.id]: savedProject }}
        onCreateProject={() => "new-project"}
        onOpenProject={vi.fn()}
        onOpenSettings={vi.fn()}
        onStartWorkTask={vi.fn().mockResolvedValue(undefined)}
        isGenerating={false}
        chat={<div>Полноэкранный чат</div>}
        work={<div>Рабочее пространство проекта</div>}
      />,
    );

    expect(screen.getByRole("heading", { name: "Главная" })).toBeVisible();
    expect(screen.getByRole("navigation", { name: "Список проектов" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Сохранённый проект" }));
    await waitFor(() => expect(screen.getByTestId("nova-workspace-screen")).toBeVisible());
    expect(screen.getByText("Полноэкранный чат")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Чат" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByTestId("project-info-panel")).toBeNull();
    expect(screen.queryByText("Недавние проекты")).toBeNull();
  });

  it("hands the active chat request and project file list into Work mode", () => {
    renderShell(savedProject.id, { [savedProject.id]: {
      ...savedProject,
      files: { "src/App.tsx": "secret file contents", "README.md": "# demo" },
    } as Conversation });

    fireEvent.click(screen.getByRole("button", { name: "Работа" }));
    const handoff = screen.getByTestId("nova-work-context");
    expect(handoff).toBeInTheDocument();
    expect(handoff).toHaveTextContent("Продолжи разработку проекта");
    expect(handoff).toHaveTextContent("src/App.tsx");
    expect(handoff).not.toHaveTextContent("secret file contents");
    expect(handoff).toHaveTextContent("Контекст из чата подключён");
  });

  it("starts the last project task directly from Work mode", () => {
    const onStartWorkTask = vi.fn().mockResolvedValue(undefined);
    renderShell(
      savedProject.id,
      {
        [savedProject.id]: {
          ...savedProject,
          files: {
            "src/App.tsx": "secret file contents",
            "README.md": "# demo",
          },
        } as Conversation,
      },
      <div>Чат</div>,
      onStartWorkTask,
    );

    fireEvent.click(screen.getByRole("button", { name: "Работа" }));
    fireEvent.click(screen.getByRole("button", { name: "Запустить задачу в NOVA" }));

    expect(onStartWorkTask).toHaveBeenCalledTimes(1);
    const prompt = onStartWorkTask.mock.calls[0][0];
    expect(prompt).toContain("Продолжи работу над последним запросом");
    expect(prompt).toContain("Продолжи разработку проекта");
    expect(prompt).toContain("src/App.tsx");
    expect(prompt).not.toContain("secret file contents");
  });

  it("disables work execution while NOVA is already generating", () => {
    renderShell(
      savedProject.id,
      { [savedProject.id]: savedProject },
      <div>Чат</div>,
      vi.fn().mockResolvedValue(undefined),
      true,
    );
    fireEvent.click(screen.getByRole("button", { name: "Работа" }));
    expect(screen.getByRole("button", { name: "NOVA выполняет задачу…" })).toBeDisabled();
  });

  it("switches between chat and the actual project workspace", async () => {
    renderShell(savedProject.id, { [savedProject.id]: savedProject });

    fireEvent.click(screen.getByRole("button", { name: "Работа" }));
    expect(screen.getByText("Рабочее пространство проекта")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Работа" })).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(screen.getByRole("button", { name: "Чат" }));
    expect(screen.getByText("Полноэкранный чат")).toBeTruthy();
  });

  it("keeps the chat and its draft component mounted while changing screens", () => {
    const onUnmount = vi.fn();
    function ChatWithLifecycle() {
      useEffect(() => () => onUnmount(), []);
      return <div>Полноэкранный чат</div>;
    }

    renderShell(savedProject.id, { [savedProject.id]: savedProject }, <ChatWithLifecycle />);

    fireEvent.click(screen.getByRole("button", { name: "Работа" }));
    expect(onUnmount).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Чат" }));
    expect(onUnmount).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Инструменты" }));
    expect(screen.getByRole("button", { name: "Инструменты" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("heading", { name: "Возможности NOVA" })).toBeVisible();
    expect(onUnmount).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Главная" }));
    expect(screen.getByRole("heading", { name: "Главная" })).toBeVisible();
    expect(onUnmount).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Библиотека знаний" }));
    expect(onUnmount).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Поиск проектов" }));
    expect(onUnmount).not.toHaveBeenCalled();
  });

  it("opens real MCP and Skills management from the Tools page", () => {
    renderShell(null, {});
    fireEvent.click(screen.getByRole("button", { name: "Инструменты" }));

    fireEvent.click(screen.getByRole("button", { name: "Настроить подключения" }));
    expect(screen.getByTestId("mcp-management-panel")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Управлять навыками" }));
    expect(screen.getByTestId("skills-management-panel")).toBeVisible();
  });

  it("shows persisted task status and opens the linked project", () => {
    const journal = useTaskJournalStore.getState();
    journal.startTask({
      id: "task-running",
      conversationId: savedProject.id,
      kind: "conversation",
    });
    journal.setPhase("task-running", "verifying");
    journal.recordEvent("task-running", { kind: "tool_started", toolName: "run_tests" });

    const onOpenProject = vi.fn();
    render(
      <StudioShell
        activeId={null}
        conversations={{ [savedProject.id]: savedProject }}
        onCreateProject={() => "new-project"}
        onOpenProject={onOpenProject}
        onOpenSettings={vi.fn()}
        onStartWorkTask={vi.fn().mockResolvedValue(undefined)}
        isGenerating={false}
        chat={<div>Чат</div>}
        work={<div>Работа</div>}
      />,
    );

    const entry = screen.getByTestId("nova-task-entry-task-running");
    expect(entry).toHaveAttribute("data-status", "running");
    expect(entry).toHaveTextContent("Выполняется");
    expect(entry).toHaveTextContent("Проверка");
    expect(entry).toHaveTextContent("run_tests");

    fireEvent.click(entry);
    expect(onOpenProject).toHaveBeenCalledWith(savedProject.id);
  });

  it("labels delegated agents and shows completed and interrupted states honestly", () => {
    const journal = useTaskJournalStore.getState();
    journal.startTask({
      id: "task-agent",
      conversationId: savedProject.id,
      kind: "subagent",
      label: "code-explorer",
    });
    journal.finishTask("task-agent", "completed");
    journal.startTask({
      id: "task-interrupted",
      conversationId: savedProject.id,
      kind: "conversation",
    });
    journal.finishTask("task-interrupted", "interrupted");

    renderShell(null, { [savedProject.id]: savedProject });

    expect(screen.getByTestId("nova-task-entry-task-agent")).toHaveTextContent("Агент · code-explorer");
    expect(screen.getByTestId("nova-task-entry-task-agent")).toHaveTextContent("Завершена");
    expect(screen.getByTestId("nova-task-entry-task-interrupted")).toHaveTextContent("Прервана");
  });

  it("offers safe continuation only for interrupted root tasks", () => {
    const journal = useTaskJournalStore.getState();
    journal.startTask({
      id: "task-interrupted",
      conversationId: savedProject.id,
      kind: "conversation",
    });
    journal.finishTask("task-interrupted", "interrupted");
    journal.startTask({
      id: "task-child",
      conversationId: savedProject.id,
      kind: "subagent",
      label: "code-explorer",
    });
    journal.finishTask("task-child", "interrupted");
    journal.startTask({
      id: "task-done",
      conversationId: savedProject.id,
      kind: "conversation",
    });
    journal.finishTask("task-done", "completed");

    const onContinueTask = vi.fn().mockResolvedValue(undefined);
    renderShell(null, { [savedProject.id]: savedProject }, undefined, undefined, false, onContinueTask);

    const resumeButton = screen.getByTestId("nova-task-resume-task-interrupted");
    expect(resumeButton).toHaveTextContent("Продолжить");
    expect(screen.queryByTestId("nova-task-resume-task-child")).toBeNull();
    expect(screen.queryByTestId("nova-task-resume-task-done")).toBeNull();

    fireEvent.click(resumeButton);
    expect(onContinueTask).toHaveBeenCalledWith(
      expect.objectContaining({ id: "task-interrupted", conversationId: savedProject.id }),
    );
  });

  it("shows persisted API and Local CLI token usage without guessing spend", () => {
    const usageProject = {
      ...savedProject,
      messages: [
        {
          role: "assistant",
          content: "API response",
          metadata: {
            modelUsage: {
              runtime: "api", provider: "openai-compatible", model: "gpt-4.1",
              inputTokens: 120, outputTokens: 55, totalTokens: 175,
            },
          },
        },
        {
          role: "assistant",
          content: "Local CLI response",
          metadata: {
            localCli: { provider: "codex", usage: { inputTokens: 8, outputTokens: 2 } },
          },
        },
      ],
    } as Conversation;

    useModelUsageLedgerStore.getState().recordSubagentUsage(
      `${usageProject.id}:subagent:usage-test-run`,
      {
        requests: 1,
        apiRequests: 1,
        localCliRequests: 0,
        inputTokens: 20,
        outputTokens: 10,
        totalTokens: 30,
        cachedInputTokens: 0,
        reasoningTokens: 0,
      },
    );

    renderShell(null, { [usageProject.id]: usageProject });

    const usageMetric = screen.getByTestId("nova-model-usage");
    expect(usageMetric).toHaveTextContent("215");
    expect(usageMetric).toHaveTextContent("Учтено запросов: 3");
    expect(usageMetric).toHaveTextContent("служебных: 0");
    expect(usageMetric).toHaveTextContent("Вход: 148");
    expect(usageMetric).toHaveTextContent("выход: 67");
    expect(usageMetric).toHaveTextContent("Стоимость не рассчитана");
  });

  it("counts model usage across branches and forked projects without double counting", () => {
    const sharedMessage = {
      id: "shared-ai-response",
      role: "assistant",
      content: "Shared response",
      metadata: {
        modelUsage: {
          runtime: "api",
          provider: "openai",
          inputTokens: 20,
          outputTokens: 20,
          totalTokens: 40,
        },
      },
    };
    const branchMessage = {
      id: "branch-ai-response",
      role: "assistant",
      content: "Branch response",
      metadata: {
        modelUsage: {
          runtime: "api",
          provider: "openai",
          inputTokens: 30,
          outputTokens: 30,
          totalTokens: 60,
        },
      },
    };
    const branchProject = {
      ...savedProject,
      id: "branch-project",
      messages: [sharedMessage],
      activeBranchId: "branch-1",
      branches: {
        "branch-1": {
          id: "branch-1",
          name: "1",
          createdAt: 1,
          updatedAt: 2,
          state: {
            messages: [sharedMessage],
            files: {},
            template: "vite-react-ts",
            isProjectInitialized: false,
          },
        },
        "branch-2": {
          id: "branch-2",
          name: "2",
          parentBranchId: "branch-1",
          createdAt: 2,
          updatedAt: 3,
          state: {
            messages: [sharedMessage, branchMessage],
            files: {},
            template: "vite-react-ts",
            isProjectInitialized: false,
          },
        },
      },
    } as Conversation;
    const forkedProject = {
      ...branchProject,
      id: "forked-project-copy",
      title: "Копия проекта",
      branches: undefined,
    } as Conversation;

    renderShell(null, {
      [branchProject.id]: branchProject,
      [forkedProject.id]: forkedProject,
    });

    const usageMetric = screen.getByTestId("nova-model-usage");
    expect(usageMetric).toHaveTextContent("100");
    expect(usageMetric).toHaveTextContent("Учтено запросов: 2");
    expect(usageMetric).toHaveTextContent("служебных: 0");
    expect(usageMetric).toHaveTextContent("Вход: 50");
    expect(usageMetric).toHaveTextContent("выход: 50");
  });

  it("does not display a false zero when a provider omits total token counts", () => {
    const usageProject = {
      ...savedProject,
      messages: [{
        id: "cache-only-response",
        role: "assistant",
        content: "Provider-reported cache detail only",
        metadata: {
          modelUsage: {
            runtime: "api",
            provider: "openai",
            cachedInputTokens: 12,
          },
        },
      }],
    } as Conversation;

    renderShell(null, { [usageProject.id]: usageProject });

    const usageMetric = screen.getByTestId("nova-model-usage");
    expect(usageMetric.querySelector("strong")).toHaveTextContent("—");
    expect(usageMetric).toHaveTextContent("Учтено запросов: 1");
    expect(usageMetric).toHaveTextContent("служебных: 0");
  });

  it("migrates recent subagent usage from the task journal into the durable ledger", async () => {
    const journal = useTaskJournalStore.getState();
    journal.startTask({
      id: "legacy-subagent-usage",
      conversationId: savedProject.id,
      kind: "subagent",
      label: "code-explorer",
    });
    journal.finishTask("legacy-subagent-usage", "completed");
    journal.recordUsage("legacy-subagent-usage", {
      requests: 1,
      apiRequests: 1,
      localCliRequests: 0,
      inputTokens: 25,
      outputTokens: 15,
      totalTokens: 40,
      cachedInputTokens: 0,
      reasoningTokens: 0,
    });

    renderShell(null, { [savedProject.id]: savedProject });

    await waitFor(() => {
      expect(screen.getByTestId("nova-model-usage")).toHaveTextContent("40");
    });
    expect(useModelUsageLedgerStore.getState().recordedSubagentTaskIds).toContain(
      "legacy-subagent-usage",
    );
  });

  it("explains the task history when no tasks have been recorded", () => {
    renderShell(null, {});
    expect(screen.getByTestId("nova-task-journal")).toHaveTextContent("Здесь появятся твои задачи");
    expect(screen.getByTestId("nova-task-journal")).toHaveTextContent("не попадают");
  });

  it("keeps a single settings entry in the left navigation", () => {
    renderShell(savedProject.id, { [savedProject.id]: savedProject });
    expect(screen.getAllByRole("button", { name: "Настройки" })).toHaveLength(1);
  });
});
