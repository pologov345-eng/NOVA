import { describe, expect, it } from "vitest";
import type { Conversation } from "../../types";
import {
  buildProjectWorkContext,
  formatProjectWorkContext,
} from "./project-work-context";

function conversation(overrides: Partial<Conversation> = {}): Conversation {
  return {
    id: "project-1",
    title: "Мой проект",
    messages: [
      { role: "user", content: "Сделай личный сайт с портфолио" },
      { role: "assistant", content: "Подготовлю структуру и страницы." },
    ],
    files: {
      "src/App.tsx": "const privateValue = 'must never be included';",
      "README.md": "# Project",
    },
    assets: {},
    template: "vite-react-ts",
    isProjectInitialized: true,
    createdAt: 1,
    updatedAt: 2,
    ...overrides,
  } as Conversation;
}

describe("project work context handoff", () => {
  it("carries the latest user request and file names without file contents", () => {
    const context = buildProjectWorkContext(conversation());
    const formatted = formatProjectWorkContext(context);

    expect(context.latestRequest).toContain("личный сайт");
    expect(formatted).toContain("src/App.tsx");
    expect(formatted).toContain("README.md");
    expect(formatted).not.toContain("must never be included");
  });

  it("uses the most recent user message and bounds recent history", () => {
    const context = buildProjectWorkContext(conversation({
      messages: [
        { role: "user", content: "Старый запрос" },
        { role: "assistant", content: "Старый ответ" },
        { role: "user", content: "Новый запрос" },
      ] as Conversation["messages"],
    }));
    expect(context.latestRequest).toBe("Новый запрос");
    expect(context.recentMessages).toHaveLength(3);
  });

  it("keeps an empty project handoff valid", () => {
    const context = buildProjectWorkContext(conversation({
      messages: [],
      files: {},
    }));
    expect(context.latestRequest).toBe("");
    expect(context.filePaths).toEqual([]);
    expect(formatProjectWorkContext(context)).toContain("ФАЙЛЫ ПРОЕКТА: пока нет");
  });
});
