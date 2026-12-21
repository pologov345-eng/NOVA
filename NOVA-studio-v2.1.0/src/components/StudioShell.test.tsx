// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useEffect, type ReactNode } from "react";
import type { Conversation } from "../types";
import { StudioShell } from "./StudioShell";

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
) {
  return render(
    <StudioShell
      activeId={activeId}
      conversations={conversations}
      onCreateProject={() => "new-project"}
      onOpenProject={vi.fn()}
      onOpenSettings={vi.fn()}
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

  it("keeps a single settings entry in the left navigation", () => {
    renderShell(savedProject.id, { [savedProject.id]: savedProject });
    expect(screen.getAllByRole("button", { name: "Настройки" })).toHaveLength(1);
  });
});
