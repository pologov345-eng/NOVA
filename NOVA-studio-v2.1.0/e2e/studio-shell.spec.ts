import { expect, test } from "@playwright/test";
import { waitForAppReady } from "./helpers/app-ready";

test("chat-first Studio shell switches to the project workbench", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await waitForAppReady(page);

  await page.evaluate(async () => {
    const { useSettingsStore } = await import("/src/store/settings/index.ts");
    useSettingsStore.setState((state) => ({
      system: { ...state.system, language: "ru", theme: "dark" },
      ai: {
        ...state.ai,
        runtime: "api",
        apiType: "openai-compatible",
        apiBaseUrl: "http://127.0.0.1:9/v1",
        apiKey: "test-only",
        model: "Studio E2E Model",
      },
    }));
  });

  const shell = page.getByTestId("nova-studio-shell");
  await expect(shell).toBeVisible();
  await expect(page.getByRole("heading", { name: "Главная" })).toBeVisible();

  const projectNavigation = page.getByRole("navigation", { name: "Список проектов" });
  await expect(projectNavigation).toBeVisible();
  await expect(projectNavigation.getByRole("button").first()).toBeVisible();
  await projectNavigation.getByRole("button").first().click();

  await expect(page.getByTestId("nova-workspace-screen")).toBeVisible();
  await expect(page.getByTestId("nova-chat-mode")).toBeVisible();
  await expect(page.getByRole("button", { name: "Чат" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Настройки" })).toHaveCount(1);

  await page.getByRole("button", { name: "Работа" }).click();
  await expect(page.getByTestId("nova-work-mode")).toBeVisible();
  await expect(page.getByRole("button", { name: "Работа" })).toHaveAttribute("aria-pressed", "true");

  await page.getByRole("button", { name: "Чат" }).click();
  await expect(page.getByTestId("nova-chat-mode")).toBeVisible();

  await page.getByRole("button", { name: "Инструменты" }).click();
  await expect(page.getByRole("heading", { name: "Инструменты" })).toBeVisible();
  await expect(page.getByText("Browser Agent и Computer Use")).toBeVisible();
  await page.getByRole("button", { name: "Главная" }).click();
  await expect(page.getByRole("heading", { name: "Главная" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Создать проект" })).toBeVisible();

  await page.screenshot({ path: testInfo.outputPath("nova-studio-chat-first.png") });
  await page.setViewportSize({ width: 760, height: 800 });
  await expect(page.getByRole("heading", { name: "Главная" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Создать проект" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("nova-studio-home-narrow.png") });
});
