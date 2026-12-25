// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useEffect, type ReactNode } from "react";
import type { Conversation } from "../types";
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
) {
  return render(
    <StudioShell
      activeId={activeId}
      conversations={conversations}
      onCreateProject={() => "new-project"}
      onOpenProject={vi.fn()}
      onOpenSettings={vi.fn()}
      onStartWorkTask={onStartWorkTask}
      isGenerating={isGenerating}
      chat={chat}
      work={<div>Рабочее пространство проекта</div>}
    />,
  );
}

describe("StudioShell chat-first workspace", () => {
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

  it("keeps a single settings entry in the left navigation", () => {
    renderShell(savedProject.id, { [savedProject.id]: savedProject });
    expect(screen.getAllByRole("button", { name: "Настройки" })).toHaveLength(1);
  });
});
