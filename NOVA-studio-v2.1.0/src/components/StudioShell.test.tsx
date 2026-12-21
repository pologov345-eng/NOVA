// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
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
) {
  return render(
    <StudioShell
      activeId={activeId}
      conversations={conversations}
      hasConfiguredModelRuntime
      isGenerating={false}
      runtime="api"
      modelLabel="Тестовая модель"
      onCreateProject={() => "new-project"}
      onOpenProject={vi.fn()}
      onOpenSettings={vi.fn()}
    >
      <div>Содержимое рабочего пространства</div>
    </StudioShell>,
  );
}

describe("StudioShell project workspace", () => {
  it("opens a restored project after asynchronous conversation hydration", async () => {
    const view = renderShell(null, {});

    expect(screen.queryByText("Содержимое рабочего пространства")).toBeNull();

    view.rerender(
      <StudioShell
        activeId={savedProject.id}
        conversations={{ [savedProject.id]: savedProject }}
        hasConfiguredModelRuntime
        isGenerating={false}
        runtime="api"
        modelLabel="Тестовая модель"
        onCreateProject={() => "new-project"}
        onOpenProject={vi.fn()}
        onOpenSettings={vi.fn()}
      >
        <div>Содержимое рабочего пространства</div>
      </StudioShell>,
    );

    await waitFor(() => {
      expect(screen.getByText("Содержимое рабочего пространства")).toBeTruthy();
    });
    expect(screen.getByTestId("project-info-panel")).toBeTruthy();
    expect(screen.getAllByText("Сохранённый проект").length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: "Главная" }));
    expect(screen.queryByText("Содержимое рабочего пространства")).toBeNull();

    const secondProject = {
      ...savedProject,
      id: "second-project",
      title: "Второй проект",
    };

    view.rerender(
      <StudioShell
        activeId={secondProject.id}
        conversations={{ [secondProject.id]: secondProject }}
        hasConfiguredModelRuntime
        isGenerating={false}
        runtime="api"
        modelLabel="Тестовая модель"
        onCreateProject={() => "new-project"}
        onOpenProject={vi.fn()}
        onOpenSettings={vi.fn()}
      >
        <div>Содержимое рабочего пространства</div>
      </StudioShell>,
    );

    await waitFor(() => {
      expect(screen.getByText("Содержимое рабочего пространства")).toBeTruthy();
    });
    expect(screen.getAllByText("Второй проект").length).toBeGreaterThan(0);
  });

  it("allows the project information panel to be collapsed", async () => {
    renderShell(savedProject.id, { [savedProject.id]: savedProject });

    const panel = await screen.findByTestId("project-info-panel");
    expect(panel).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Скрыть панель проекта" }));

    await waitFor(() => {
      expect(screen.queryByTestId("project-info-panel")).toBeNull();
    });
  });
});
