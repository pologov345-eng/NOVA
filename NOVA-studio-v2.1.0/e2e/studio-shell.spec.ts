import { expect, test } from "@playwright/test";
import { waitForAppReady } from "./helpers/app-ready";

test("NOVA Studio navigation and project information panel work across desktop and narrow layouts", async ({
  page,
}, testInfo) => {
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

  const navigation = page.getByRole("navigation", { name: "Основная навигация" });
  await expect(navigation.getByRole("button", { name: "Главная" })).toBeVisible();
  await navigation.getByRole("button", { name: "Мои проекты" }).click();
  await expect(page.getByRole("heading", { name: "Мои проекты" })).toBeVisible();
  await expect(page.getByLabel("Категория проекта", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Сортировка проектов")).toBeVisible();
  await expect(page.getByRole("group", { name: "Вид проектов" })).toBeVisible();

  await navigation.getByRole("button", { name: "Главная" }).click();
  await page.getByRole("button", { name: "Создать проект" }).click();

  const projectInfo = page.getByTestId("project-info-panel");
  await expect(projectInfo).toBeVisible();
  await expect(projectInfo.getByText("Studio E2E Model", { exact: true })).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("nova-studio-desktop.png"),
  });

  await page
    .getByRole("button", { name: "Скрыть информацию о проекте" })
    .click();
  await expect(projectInfo).toBeHidden();
  await page
    .getByRole("button", { name: "Показать информацию о проекте" })
    .click();
  await expect(projectInfo).toBeVisible();

  await page.setViewportSize({ width: 760, height: 800 });
  await expect(
    page.getByRole("button", { name: "Показать информацию о проекте" }),
  ).toBeHidden();
  await expect(projectInfo).toBeHidden();
  await page.screenshot({
    path: testInfo.outputPath("nova-studio-narrow.png"),
  });
});
