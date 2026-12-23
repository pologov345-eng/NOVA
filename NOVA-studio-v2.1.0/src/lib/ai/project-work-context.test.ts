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
    expect(formatted).toContain("ШАБЛОН ПРОЕКТА: vite-react-ts");
    expect(formatted).toContain("АКТИВНЫЙ ФАЙЛ: не выбран");
    expect(formatted).toContain("не объявляй задачу завершённой без фактической проверки");
    expect(formatted).toContain("ШАБЛОН ПРОЕКТА: vite-react-ts");
    expect(formatted).toContain("АКТИВНЫЙ ФАЙЛ: не выбран");
    expect(formatted).toContain("не объявляй задачу завершённой без фактической проверки");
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

  it("rejects absolute and traversal paths from the handoff", () => {
    const context = buildProjectWorkContext(conversation({
      files: {
        "../outside.txt": "outside",
        "/absolute.txt": "absolute",
        "C:\\private.txt": "drive",
        "src/App.tsx": "safe",
      },
      activeFile: "../outside.txt",
    }));
    expect(context.filePaths).toEqual(["src/App.tsx"]);
    expect(context.activeFile).toBeNull();
    expect(formatProjectWorkContext(context)).not.toContain("outside.txt");
    expect(formatProjectWorkContext(context)).not.toContain("absolute.txt");
  });

  it("rejects absolute and traversal paths from the handoff", () => {
    const context = buildProjectWorkContext(conversation({
      files: {
        "../outside.txt": "outside",
        "/absolute.txt": "absolute",
        "C:\\private.txt": "drive",
        "src/App.tsx": "safe",
      },
      activeFile: "../outside.txt",
    }));
    expect(context.filePaths).toEqual(["src/App.tsx"]);
    expect(context.activeFile).toBeNull();
    expect(formatProjectWorkContext(context)).not.toContain("outside.txt");
    expect(formatProjectWorkContext(context)).not.toContain("absolute.txt");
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
