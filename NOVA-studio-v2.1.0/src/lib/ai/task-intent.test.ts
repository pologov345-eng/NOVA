import { describe, expect, it } from "vitest";

import { isExplicitReadOnlyTask } from "./task-intent";

describe("explicit task intent", () => {
  it.each([
    "Посмотри проект и перечисли проблемы",
    "Проверь этот файл, ничего не меняй",
    "Проверь, не исправляй, только опиши",
    "Проанализируй архитектуру",
    "Глянь историю изменений",
    "Посмотри, что нужно исправить",
    "Проверь, не исправляй, только опиши",
    "Review this repository",
    "Read-only inspection of the changes",
    "Review what should be fixed",
    "Look at this and don't edit anything",
    "Посмотри, не надо поправлять",
    "Проверь, не нужно собирать",
    "Проверь, не надо компилировать",
    "Проверь, не требуется запускать сборку",
    "Проверь, не нужно менять код",
    "Проверь тесты",
    "Проверь, не стоит собирать проект",
    "Проверь, не требуется компилировать",
    "Проверь, не следует запускать сборку",
    "Review this, не планирую менять файлы",
    "Review the project, no need to build it",
    "Review this, don't build",
    "Inspect this; do not write files",
    "Review this, no need to refactor",
  ])("treats inspection requests as read-only: %s", (prompt) => {
    expect(isExplicitReadOnlyTask(prompt)).toBe(true);
  });

  it.each([
    "Посмотри и исправь ошибки",
    "Посмотри и поправь ошибки",
    "Посмотри и сделай правки",
    "Проверь и добавь тесты",
    "Проанализируй и реализуй улучшение",
    "Посмотри, не исправляй, но добавь тест",
    "Fix the bug after reviewing it",
    "Build and test the project",
    "Проверь и собирай проект",
    "Проверь и компилируй проект",
  ])("allows explicitly requested work: %s", (prompt) => {
    expect(isExplicitReadOnlyTask(prompt)).toBe(false);
  });

  it("does not treat a request to check tests as view-only", () => {
    expect(isExplicitReadOnlyTask("Проверь тесты")).toBe(false);
  });

  it("keeps a request to make a list read-only", () => {
    expect(isExplicitReadOnlyTask("Посмотри и сделай список проблем")).toBe(true);
  });

  it("does not infer read-only mode from an unrelated message", () => {
    expect(isExplicitReadOnlyTask("Привет, как дела?")).toBe(false);
  });
});
