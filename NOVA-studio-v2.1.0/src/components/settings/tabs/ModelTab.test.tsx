// @vitest-environment jsdom

import { act, render, screen } from "@testing-library/react";
import { useState } from "react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "../../ui/tooltip";
import { useSettingsStore } from "../../../store/settings";
import { aiDefaults } from "../../../store/settings/ai";
import type { AISettings } from "../../../store/settings";
import { systemDefaults } from "../../../store/settings/system";
import { ModelTab } from "./ModelTab";
import { DEFAULT_OPENAI_MODEL } from "../../../lib/ai/provider-config";

const { disconnectKiloOAuthMock } = vi.hoisted(() => ({
  disconnectKiloOAuthMock: vi.fn(),
}));

vi.mock("../../../lib/ai/kilo-oauth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../lib/ai/kilo-oauth")>();
  return { ...actual, disconnectKiloOAuth: disconnectKiloOAuthMock };
});

const defaultEnsureLocalCliHostObservation =
  useSettingsStore.getState().ensureLocalCliHostObservation;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  disconnectKiloOAuthMock.mockReset();
  Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
});

function hostCache(status: "supported" | "unsupported" | "error" | null) {
  return {
    schemaVersion: 1 as const,
    host: status ? { status, checkedAt: 1 } : null,
    providers: {},
  };
}

describe("ModelTab local-agent capability", () => {
  beforeEach(() => {
    Element.prototype.hasPointerCapture = vi.fn(() => false);
    Element.prototype.setPointerCapture = vi.fn();
    Element.prototype.releasePointerCapture = vi.fn();
    Element.prototype.scrollIntoView = vi.fn();
    useSettingsStore.setState({
      system: { ...systemDefaults, language: "en" },
      localCliObservationCache: hostCache(null),
      ensureLocalCliHostObservation: defaultEnsureLocalCliHostObservation,
    });
  });

  it("shows capability errors and retries explicitly", async () => {
    const user = userEvent.setup();
    const refresh = vi.fn(async () => ({
      status: "error" as const,
      checkedAt: 2,
    }));
    useSettingsStore.setState({
      localCliObservationCache: hostCache("error"),
      ensureLocalCliHostObservation: refresh,
    });

    render(
      <TooltipProvider>
        <ModelTab
          formData={{ ...aiDefaults, runtime: "localCli" }}
          setFormData={vi.fn()}
        />
      </TooltipProvider>,
    );

    expect(screen.getByRole("alert")).toHaveTextContent("CLI unavailable");
    await user.click(screen.getByRole("button", { name: "Rescan" }));
    expect(refresh).toHaveBeenCalledWith(true);
  });

  it("distinguishes loading and unsupported platforms", () => {
    const refresh = vi.fn(
      () =>
        new Promise<{ status: "supported"; checkedAt: number }>(
          () => undefined,
        ),
    );
    useSettingsStore.setState({
      localCliObservationCache: hostCache(null),
      ensureLocalCliHostObservation: refresh,
    });
    const { rerender } = render(
      <TooltipProvider>
        <ModelTab
          formData={{ ...aiDefaults, runtime: "localCli" }}
          setFormData={vi.fn()}
        />
      </TooltipProvider>,
    );

    expect(screen.getByRole("status")).toHaveTextContent("Detecting local CLI");

    act(() => {
      useSettingsStore.setState({
        localCliObservationCache: hostCache("unsupported"),
      });
    });
    rerender(
      <TooltipProvider>
        <ModelTab
          formData={{ ...aiDefaults, runtime: "localCli" }}
          setFormData={vi.fn()}
        />
      </TooltipProvider>,
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "Local CLI is desktop-only",
    );
  });

  it("groups provider choices into popular, additional, local, and custom sections", async () => {
    const user = userEvent.setup();
    useSettingsStore.setState({
      localCliObservationCache: hostCache("unsupported"),
    });

    render(
      <TooltipProvider>
        <ModelTab formData={aiDefaults} setFormData={vi.fn()} />
      </TooltipProvider>,
    );

    await user.click(screen.getByRole("combobox", { name: "Провайдер" }));
    expect(screen.getByText("Популярные")).toBeVisible();
    expect(screen.getByText("Другие провайдеры")).toBeVisible();
    expect(screen.getByText("Локальные модели · без API-ключа")).toBeVisible();
    expect(screen.getByText("Своё подключение")).toBeVisible();
  });

  it("preserves the previous active provider as a saved profile when selecting another provider", async () => {
    const user = userEvent.setup();
    useSettingsStore.setState({
      localCliObservationCache: hostCache("unsupported"),
    });
    function StatefulModelTab() {
      const [formData, updateFormData] = useState<AISettings>({
        ...aiDefaults,
        apiBaseUrl: "https://api.groq.com/openai/v1",
        apiKey: "groq-existing-key",
        model: "llama-3.3-70b-versatile",
      });
      return (
        <>
          <ModelTab formData={formData} setFormData={updateFormData} />
          <output data-testid="saved-profile-state">{JSON.stringify(formData.apiProfiles ?? [])}</output>
        </>
      );
    }
    render(
      <TooltipProvider>
        <StatefulModelTab />
      </TooltipProvider>,
    );

    await user.click(screen.getByRole("combobox", { name: "Провайдер" }));
    await user.click(screen.getByRole("option", { name: "Gemini" }));

    expect(screen.getByTestId("saved-profile-state")).toHaveTextContent("Groq");
    expect(screen.getByTestId("saved-profile-state")).toHaveTextContent("groq-existing-key");
  });

  it("explains why OpenRouter one-click sign-in is unavailable in browser mode", async () => {
    const user = userEvent.setup();
    useSettingsStore.setState({
      localCliObservationCache: hostCache("unsupported"),
    });

    function StatefulModelTab() {
      const [formData, updateFormData] = useState<AISettings>(aiDefaults);
      return <ModelTab formData={formData} setFormData={updateFormData} />;
    }

    render(
      <TooltipProvider>
        <StatefulModelTab />
      </TooltipProvider>,
    );

    await user.click(screen.getByRole("combobox", { name: "Провайдер" }));
    await user.click(screen.getByRole("option", { name: "OpenRouter" }));

    expect(screen.getByTestId("openrouter-oauth")).toHaveTextContent(
      "Автоматический вход доступен в настольной NOVA",
    );
    expect(screen.getByTestId("openrouter-oauth")).toHaveTextContent(
      "Связке ключей macOS",
    );
    expect(screen.queryByRole("button", { name: "Войти через OpenRouter" }))
      .not.toBeInTheDocument();
  });

  it("hides provider URL details and links to the official API key page", async () => {
    const user = userEvent.setup();
    useSettingsStore.setState({
      localCliObservationCache: hostCache("unsupported"),
    });

    function StatefulModelTab() {
      const [formData, updateFormData] = useState<AISettings>(aiDefaults);
      return <ModelTab formData={formData} setFormData={updateFormData} />;
    }

    render(
      <TooltipProvider>
        <StatefulModelTab />
      </TooltipProvider>,
    );

    await user.click(screen.getByRole("combobox", { name: "Провайдер" }));
    await user.click(screen.getByRole("option", { name: "Claude" }));
    expect(screen.getByRole("link", { name: "Получить API-ключ Claude ↗" }))
      .toHaveAttribute("href", "https://platform.claude.com/settings/keys");

    await user.click(screen.getByText("Другой API и расширенные настройки"));
    expect(screen.queryByLabelText("Адрес API")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Формат API")).not.toBeInTheDocument();
    expect(screen.getByText(/уже настроены NOVA автоматически/i)).toBeVisible();
  });

  it("shows endpoint fields only for a custom API provider", async () => {
    const user = userEvent.setup();
    useSettingsStore.setState({
      localCliObservationCache: hostCache("unsupported"),
    });

    function StatefulModelTab() {
      const [formData, updateFormData] = useState<AISettings>(aiDefaults);
      return <ModelTab formData={formData} setFormData={updateFormData} />;
    }

    render(
      <TooltipProvider>
        <StatefulModelTab />
      </TooltipProvider>,
    );

    await user.click(screen.getByRole("combobox", { name: "Провайдер" }));
    await user.click(screen.getByRole("option", { name: "Другой API" }));
    await user.click(screen.getByText("Другой API и расширенные настройки"));
    expect(screen.getByLabelText("Адрес API")).toBeVisible();
    expect(screen.getByLabelText("Формат API")).toBeVisible();
  });

  it("sets the OpenAI-family default when the API type changes", async () => {
    const user = userEvent.setup();
    const setFormData = vi.fn();
    useSettingsStore.setState({
      localCliObservationCache: hostCache("unsupported"),
    });
    render(
      <TooltipProvider>
        <ModelTab
          formData={{
            ...aiDefaults,
            apiType: "anthropic",
            apiBaseUrl: "",
            model: "claude-custom",
          }}
          setFormData={setFormData}
        />
      </TooltipProvider>,
    );

    await user.click(screen.getByText("Другой API и расширенные настройки"));
    await user.click(screen.getByRole("combobox", { name: "Формат API" }));
    await user.click(
      screen.getByRole("option", { name: /OpenAI Compatible/i }),
    );

    expect(setFormData).toHaveBeenCalledWith(
      expect.objectContaining({
        apiType: "openai-compatible",
        apiBaseUrl: "http://localhost:11434",
        model: DEFAULT_OPENAI_MODEL,
      }),
    );
  });

  it("selects a named provider and resolves its endpoint automatically", async () => {
    const user = userEvent.setup();
    const setFormData = vi.fn();
    useSettingsStore.setState({
      localCliObservationCache: hostCache("unsupported"),
    });

    render(
      <TooltipProvider>
        <ModelTab
          formData={{ ...aiDefaults, apiKey: "previous-provider-secret" }}
          setFormData={setFormData}
        />
      </TooltipProvider>,
    );

    await user.click(screen.getByRole("combobox", { name: "Провайдер" }));
    await user.click(screen.getByRole("option", { name: "Claude" }));
    expect(setFormData).toHaveBeenCalledWith(
      expect.objectContaining({
        apiType: "anthropic",
        apiBaseUrl: "https://api.anthropic.com",
        modelSelectionMode: "automatic",
        apiKey: "",
      }),
    );
  });

  it("explains that Kilo OAuth sign-in is desktop-only in browser mode", () => {
    useSettingsStore.setState({
      localCliObservationCache: hostCache("unsupported"),
    });

    render(
      <TooltipProvider>
        <ModelTab
          formData={{
            ...aiDefaults,
            apiType: "openai-compatible",
            apiBaseUrl: "https://ai-gateway.kilo.ai/api/v1",
            authMode: "apiKey",
          }}
          setFormData={vi.fn()}
        />
      </TooltipProvider>,
    );

    expect(screen.getByTestId("kilo-oauth")).toHaveTextContent("Автоматический вход доступен в настольной NOVA");
    expect(screen.queryByRole("button", { name: /Войти через Kilo/ })).not.toBeInTheDocument();
  });

  it("disconnects Kilo, clears the active connection and removes Kilo OAuth profiles", async () => {
    const user = userEvent.setup();
    const setFormData = vi.fn();
    const saveConnection = vi.fn();
    disconnectKiloOAuthMock.mockResolvedValue({ revoked: true });
    Object.defineProperty(window, "__TAURI_INTERNALS__", {
      configurable: true,
      value: {},
    });
    useSettingsStore.setState({
      localCliObservationCache: hostCache("unsupported"),
    });

    render(
      <TooltipProvider>
        <ModelTab
          formData={{
            ...aiDefaults,
            apiType: "openai-compatible",
            apiBaseUrl: "https://ai-gateway.kilo.ai/api/v1",
            authMode: "kiloOAuth",
            apiKey: "",
            model: "qwen3-coder-480b",
            apiProfiles: [
              {
                id: "kilo-profile",
                name: "Kilo account",
                apiType: "openai-compatible",
                apiBaseUrl: "https://ai-gateway.kilo.ai/api/v1",
                model: "qwen3-coder-480b",
                authMode: "kiloOAuth",
              },
              {
                id: "openai-profile",
                name: "OpenAI",
                apiType: "openai",
                apiBaseUrl: "https://api.openai.com",
                apiKey: "openai-profile-key",
                model: "gpt-4.1",
              },
            ],
          }}
          setFormData={setFormData}
          onSaveConnection={() => true}
          onDisconnectConnection={saveConnection}
        />
      </TooltipProvider>,
    );

    await user.click(screen.getByRole("button", { name: "Отключить Kilo" }));

    expect(disconnectKiloOAuthMock).toHaveBeenCalledOnce();
    expect(saveConnection).toHaveBeenCalledWith(
      expect.objectContaining({
        apiKey: "",
        apiBaseUrl: "",
        model: "",
        authMode: "apiKey",
        apiProfiles: [
          expect.objectContaining({ id: "openai-profile" }),
        ],
      }),
    );
    expect(setFormData).toHaveBeenCalledWith(
      expect.objectContaining({ apiBaseUrl: "", authMode: "apiKey" }),
    );
    expect(screen.getByTestId("kilo-oauth")).toHaveTextContent("Kilo отключён");
  });

  it("keeps Qwen model selection manual without probing an unsupported catalog", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    useSettingsStore.setState({
      localCliObservationCache: hostCache("unsupported"),
    });

    render(
      <TooltipProvider>
        <ModelTab
          formData={{
            ...aiDefaults,
            apiType: "openai-compatible",
            apiBaseUrl:
              "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
            apiKey: "test-key",
            model: "qwen3.8-flash",
          }}
          setFormData={vi.fn()}
        />
      </TooltipProvider>,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByText("qwen3.8-flash")).toBeVisible();
  });

  it("selects the verified Qwen Model Studio endpoint", async () => {
    const user = userEvent.setup();
    const setFormData = vi.fn();
    useSettingsStore.setState({
      localCliObservationCache: hostCache("unsupported"),
    });

    render(
      <TooltipProvider>
        <ModelTab formData={aiDefaults} setFormData={setFormData} />
      </TooltipProvider>,
    );

    await user.click(screen.getByRole("combobox", { name: "Провайдер" }));
    await user.click(screen.getByRole("option", { name: "Qwen" }));

    expect(setFormData).toHaveBeenCalledWith(
      expect.objectContaining({
        apiType: "openai-compatible",
        apiBaseUrl: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
        model: "qwen-plus",
        modelSelectionMode: "automatic",
      }),
    );
  });

  it("uses the native Google Gemini API endpoint when Google API type is selected", async () => {
    const user = userEvent.setup();
    const setFormData = vi.fn();
    useSettingsStore.setState({
      localCliObservationCache: hostCache("unsupported"),
    });

    render(
      <TooltipProvider>
        <ModelTab formData={aiDefaults} setFormData={setFormData} />
      </TooltipProvider>,
    );

    await user.click(screen.getByText("Другой API и расширенные настройки"));
    await user.click(screen.getByRole("combobox", { name: "Формат API" }));
    await user.click(screen.getByRole("option", { name: /Google/i }));

    expect(setFormData).toHaveBeenCalledWith(
      expect.objectContaining({
        apiType: "google",
        apiBaseUrl: "https://generativelanguage.googleapis.com",
      }),
    );
  });

  it("shows a clear local-model download link and does not ask for an API key", async () => {
    const user = userEvent.setup();
    useSettingsStore.setState({
      localCliObservationCache: hostCache("unsupported"),
    });

    function StatefulModelTab() {
      const [formData, updateFormData] = useState<AISettings>(aiDefaults);
      return <ModelTab formData={formData} setFormData={updateFormData} />;
    }

    render(
      <TooltipProvider>
        <StatefulModelTab />
      </TooltipProvider>,
    );

    await user.click(screen.getByRole("combobox", { name: "Провайдер" }));
    await user.click(screen.getByRole("option", { name: "Ollama" }));
    expect(screen.getByRole("link", { name: "Скачать Ollama ↗" }))
      .toHaveAttribute("href", "https://ollama.com/download");
    expect(screen.getByRole("link", { name: "Каталог моделей Ollama ↗" }))
      .toHaveAttribute("href", "https://ollama.com/library");
    expect(screen.queryByLabelText("Ключ API")).not.toBeInTheDocument();
  });

  it("hides the runtime setting when web only supports API", () => {
    useSettingsStore.setState({
      localCliObservationCache: hostCache("unsupported"),
    });

    render(
      <TooltipProvider>
        <ModelTab formData={aiDefaults} setFormData={vi.fn()} />
      </TooltipProvider>,
    );

    expect(
      screen.queryByRole("group", { name: "Runtime" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText("Другой API и расширенные настройки").closest("details"),
    ).not.toHaveAttribute("open");
    expect(screen.getByLabelText("Провайдер")).toBeVisible();
    expect(screen.getByLabelText("Адрес API")).not.toBeVisible();
  });


  it("updates the selected API profile without creating a duplicate", async () => {
    const user = userEvent.setup();
    const setFormData = vi.fn();
    useSettingsStore.setState({
      localCliObservationCache: hostCache("unsupported"),
    });
    const savedProfile = {
      id: "profile-1",
      name: "Existing profile",
      apiType: "openai-compatible" as const,
      apiBaseUrl: "https://api.example.com/v1",
      model: "old-model",
      apiKey: "old-key",
    };
    function StatefulModelTab() {
      const [formData, updateFormData] = useState<AISettings>({
        ...aiDefaults,
        apiProfiles: [savedProfile],
      });
      return (
        <ModelTab
          formData={formData}
          setFormData={(next) => {
            updateFormData(next);
            setFormData(next);
          }}
        />
      );
    }

    render(
      <TooltipProvider>
        <StatefulModelTab />
      </TooltipProvider>,
    );

    await user.click(screen.getByText("Сохранённые подключения"));
    await user.click(screen.getByRole("combobox", { name: "Saved connections" }));
    await user.click(screen.getByRole("option", { name: "Existing profile" }));
    await user.clear(screen.getByLabelText("Ключ API"));
    await user.type(screen.getByLabelText("Ключ API"), "new-key");
    await user.click(screen.getByRole("button", { name: "Сохранить профиль" }));

    expect(setFormData).toHaveBeenLastCalledWith(
      expect.objectContaining({
        apiProfiles: [
          expect.objectContaining({
            id: "profile-1",
            name: "Existing profile",
            apiKey: "new-key",
          }),
        ],
      }),
    );
  });

  it("shows the key field immediately and verifies a real model response before saving", async () => {
    const user = userEvent.setup();
    const saveConnection = vi.fn(() => true);
    const setFormData = vi.fn();
    const fetchMock = vi.fn().mockResolvedValue(Response.json({
      choices: [{ message: { content: "model connection works" } }],
    }));
    vi.stubGlobal("fetch", fetchMock);
    useSettingsStore.setState({
      localCliObservationCache: hostCache("unsupported"),
    });
    const draft: AISettings = {
      ...aiDefaults,
      apiType: "openai-compatible",
      apiBaseUrl: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
      apiKey: "test-key",
      model: "qwen-plus",
      modelSelectionMode: "automatic",
    };

    render(
      <TooltipProvider>
        <ModelTab
          formData={draft}
          setFormData={setFormData}
          onSaveConnection={saveConnection}
        />
      </TooltipProvider>,
    );

    expect(screen.getByLabelText("Ключ API")).toBeVisible();
    expect(screen.getByText(/localStorage без шифрования/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Подключить и проверить" }));

    expect(fetchMock).toHaveBeenCalledWith(
      "https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ Authorization: "Bearer test-key" }),
      }),
    );
    expect(saveConnection).toHaveBeenCalledWith(
      expect.objectContaining({
        ...draft,
        model: "qwen-plus",
        apiProfiles: [
          expect.objectContaining({
            name: "Qwen",
            apiType: "openai-compatible",
            apiBaseUrl: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
            model: "qwen-plus",
            apiKey: "test-key",
          }),
        ],
      }),
    );
    expect(screen.getByText(/Подключение работает:/)).toBeInTheDocument();
  });

  it("offers Kilo personal access token setup as well as desktop OAuth", async () => {
    const user = userEvent.setup();
    useSettingsStore.setState({ localCliObservationCache: hostCache("unsupported") });
    function StatefulModelTab() {
      const [formData, updateFormData] = useState<AISettings>(aiDefaults);
      return <ModelTab formData={formData} setFormData={updateFormData} />;
    }
    render(<TooltipProvider><StatefulModelTab /></TooltipProvider>);

    await user.click(screen.getByRole("combobox", { name: "Провайдер" }));
    await user.click(screen.getByRole("option", { name: "Kilo" }));

    expect(screen.getByLabelText("Ключ API")).toBeVisible();
    expect(screen.getByRole("link", { name: /API-ключ/i })).toHaveAttribute("href", "https://app.kilo.ai/profile");
    expect(screen.getByTestId("kilo-oauth")).toHaveTextContent("Автоматический вход доступен в настольной NOVA");
  });

  it("requires a Cloudflare Account ID and exposes the key input directly", async () => {
    const user = userEvent.setup();
    useSettingsStore.setState({
      localCliObservationCache: hostCache("unsupported"),
    });
    function StatefulModelTab() {
      const [formData, updateFormData] = useState<AISettings>(aiDefaults);
      return <ModelTab formData={formData} setFormData={updateFormData} />;
    }
    render(
      <TooltipProvider>
        <StatefulModelTab />
      </TooltipProvider>,
    );

    await user.click(screen.getByRole("combobox", { name: "Провайдер" }));
    await user.click(screen.getByRole("option", { name: "Cloudflare Workers AI" }));
    expect(screen.getByLabelText("Cloudflare Account ID")).toBeVisible();
    await user.type(screen.getByLabelText("Cloudflare Account ID"), "023e105f4ecef8ad9ca31a8372d0c353");
    expect(screen.getByLabelText("Cloudflare Account ID")).toHaveValue("023e105f4ecef8ad9ca31a8372d0c353");
    expect(screen.getByLabelText("Ключ API")).toBeVisible();
    expect(screen.getByRole("button", { name: "Подключить и проверить" })).toBeDisabled();
  });

  it("checks OpenRouter key spending limits only after an explicit click", async () => {
    const user = userEvent.setup();
    const limitsPayload = {
      data: {
        usage: 1.25,
        usage_daily: 0.25,
        usage_weekly: 0.75,
        usage_monthly: 1.25,
        limit: 10,
        limit_reset: "monthly",
        limit_remaining: 8.75,
        free_model_daily_requests: { used: 4, limit: 50, remaining: 46 },
        effective_budget: {
          scope: "key_limit",
          limit_usd: 10,
          spend_usd: 1.25,
          remaining_usd: 8.75,
          reset_interval: "monthly",
          resets_at: null,
        },
      },
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL) =>
      String(input).endsWith("/key")
        ? Response.json(limitsPayload)
        : Response.json({ data: [{ id: "openai/gpt-4.1-mini" }] }),
    );
    vi.stubGlobal("fetch", fetchMock);
    useSettingsStore.setState({
      localCliObservationCache: hostCache("unsupported"),
    });

    render(
      <TooltipProvider>
        <ModelTab
          formData={{
            ...aiDefaults,
            runtime: "api",
            apiType: "openai-compatible",
            apiBaseUrl: "https://openrouter.ai/api",
            apiKey: "openrouter-test-key",
            model: "openrouter/auto",
          }}
          setFormData={vi.fn()}
        />
      </TooltipProvider>,
    );

    const checkButton = screen.getByRole("button", { name: "Проверить расход и лимит" });
    expect(fetchMock).not.toHaveBeenCalledWith(
      "https://openrouter.ai/api/v1/key",
      expect.anything(),
    );

    await user.click(checkButton);
    expect(await screen.findByText(/Расход по этому ключу за всё время/)).toBeVisible();
    expect(screen.getByText(/Это лимиты и расход API-ключа, а не баланс аккаунта/)).toBeVisible();
    expect(screen.getByText(/Сегодня \(UTC\):/)).toBeVisible();
    expect(screen.getByText(/Эта неделя \(UTC, с понедельника\):/)).toBeVisible();
    expect(screen.getByText(/Этот месяц \(UTC\):/)).toBeVisible();
    expect(screen.getByText(/Период: ежемесячно/)).toBeVisible();
    expect(screen.getByText(/Бесплатные модели сегодня \(UTC\): осталось 46 из 50 запросов/)).toBeVisible();
    expect(fetchMock).toHaveBeenCalledWith(
      "https://openrouter.ai/api/v1/key",
      expect.objectContaining({
        headers: { Authorization: "Bearer openrouter-test-key" },
      }),
    );
  });

  it("shows an actionable message when the provider rejects the API key", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 401 }),
    );
    useSettingsStore.setState({
      localCliObservationCache: hostCache("unsupported"),
    });

    render(
      <TooltipProvider>
        <ModelTab
          formData={{
            ...aiDefaults,
            runtime: "api",
            apiType: "openai-compatible",
            apiBaseUrl: "https://api.example.com/v1",
            apiKey: "invalid-key",
            model: "example-model",
          }}
          setFormData={vi.fn()}
        />
      </TooltipProvider>,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });

    expect(screen.getByRole("alert")).toHaveTextContent(
      "The API key was rejected",
    );
  });

  it("keeps the runtime setting when local agents are supported", () => {
    useSettingsStore.setState({
      localCliObservationCache: hostCache("supported"),
    });

    render(
      <TooltipProvider>
        <ModelTab formData={aiDefaults} setFormData={vi.fn()} />
      </TooltipProvider>,
    );

    const runtime = screen.getByRole("group", { name: "Runtime" });
    expect(runtime).toBeVisible();
    expect(runtime).toHaveTextContent("API");
    expect(runtime).toHaveTextContent("Local CLI");
  });
});
