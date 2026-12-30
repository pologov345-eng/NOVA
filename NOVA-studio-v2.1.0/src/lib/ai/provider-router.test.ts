import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearProviderConnectionHealth,
  clearProviderModelCatalogCache,
  createAgentProviderRouteRequirements,
  getRoutableProviderConnections,
  recordProviderConnectionFailure,
  recordProviderConnectionSuccess,
  selectProviderForTask,
} from "./provider-router";
import type { ProviderRouterSettings } from "./provider-router";
import type { ApiModelMetadata, ApiType } from "./provider-config";

function createSettings(
  overrides: Partial<ProviderRouterSettings> = {},
): ProviderRouterSettings {
  return {
    runtime: "api",
    apiType: "openai",
    apiBaseUrl: "https://api.openai.com",
    apiKey: "active-secret",
    model: "gpt-4.1",
    modelSelectionMode: "automatic",
    apiProfiles: [
      {
        id: "qwen-profile",
        name: "Qwen Cloud",
        apiType: "openai-compatible",
        apiBaseUrl: "https://qwen.example.com/v1",
        apiKey: "qwen-secret",
        model: "qwen-plus",
      },
    ],
    ...overrides,
  };
}

describe("provider task router", () => {
  beforeEach(() => {
    clearProviderModelCatalogCache();
    clearProviderConnectionHealth();
  });

  afterEach(() => {
    // Router health is process-local application state. Always restore it
    // after this suite so tests in other files cannot inherit provider cooldowns.
    clearProviderModelCatalogCache();
    clearProviderConnectionHealth();
  });

  it("requires tool support for every agent run and exact image/PDF modalities from attachments", () => {
    expect(createAgentProviderRouteRequirements()).toEqual({
      inputModalities: [],
      requiredParameters: ["tools"],
    });
    expect(createAgentProviderRouteRequirements([
      { type: "image", mimeType: "image/png" },
      { type: "file", mimeType: "application/pdf" },
      { type: "file", mimeType: "text/plain" },
      { type: "image", mimeType: "image/jpeg" },
      { type: "file", mimeType: "image/webp" },
    ])).toEqual({
      inputModalities: ["image", "file"],
      requiredParameters: ["tools"],
    });
  });

  it("labels account-specific Cloudflare Workers AI endpoints correctly", () => {
    const connections = getRoutableProviderConnections(createSettings({
      apiType: "openai-compatible",
      apiBaseUrl: "https://api.cloudflare.com/client/v4/accounts/0123456789abcdef0123456789abcdef/ai/v1",
      apiKey: "cloudflare-secret",
      model: "some-model",
      apiProfiles: [],
    }));

    expect(connections[0]?.name).toBe("Cloudflare Workers AI");
  });

  it("prefers the compatible DeepInfra chat model with the larger catalogue context", async () => {
    const settings = createSettings({
      apiType: "openai-compatible",
      apiBaseUrl: "https://api.deepinfra.com/v1/openai",
      apiKey: "deepinfra-secret",
      model: "meta-llama/Meta-Llama-4-Scout-17B-16E-Instruct",
      apiProfiles: [],
    });
    const fetchModels = vi.fn();
    const fetchModelCapabilities = vi.fn(async (): Promise<ApiModelMetadata[]> => [
      {
        id: "deepseek-ai/DeepSeek-V4.1-Flash",
        inputModalities: ["text", "image"],
        supportedParameters: ["tools", "reasoning"],
        contextLength: 1048576,
      },
      {
        id: "meta-llama/Meta-Llama-4-Scout-17B-16E-Instruct",
        supportedParameters: ["tools"],
        contextLength: 327680,
      },
    ]);

    const route = await selectProviderForTask({
      settings,
      prompt: "Implement and test the requested change",
      requirements: { requiredParameters: ["tools"] },
      fetchModels,
      fetchModelCapabilities,
    });

    expect(route).toMatchObject({
      connection: { id: "active", apiType: "openai-compatible" },
      model: "deepseek-ai/DeepSeek-V4.1-Flash",
      method: "automatic",
    });
    expect(fetchModelCapabilities).toHaveBeenCalledOnce();
    expect(fetchModels).not.toHaveBeenCalled();
  });

  it("does not route DeepInfra chat models to image tasks without an explicit vision modality", async () => {
    const settings = createSettings({
      apiType: "openai-compatible",
      apiBaseUrl: "https://api.deepinfra.com/v1/openai",
      apiKey: "deepinfra-secret",
      model: "meta-llama/Meta-Llama-4-Scout-17B-16E-Instruct",
      apiProfiles: [],
    });
    await expect(selectProviderForTask({
      settings,
      prompt: "Inspect this screenshot",
      requirements: {
        inputModalities: ["image"],
        requiredParameters: ["tools"],
      },
      fetchModelCapabilities: vi.fn(async (): Promise<ApiModelMetadata[]> => [{
        id: "meta-llama/Meta-Llama-4-Scout-17B-16E-Instruct",
        supportedParameters: ["tools"],
        contextLength: 327680,
      }]),
    })).rejects.toThrow("could not verify a connected model");
  });

  it("routes image requests to Mistral only when its official catalogue confirms vision and function calling", async () => {
    const settings = createSettings({
      apiType: "openai-compatible",
      apiBaseUrl: "https://api.mistral.ai/v1",
      apiKey: "mistral-secret",
      model: "mistral-small-latest",
      apiProfiles: [],
    });
    const fetchModels = vi.fn();
    const fetchModelCapabilities = vi.fn(async (): Promise<ApiModelMetadata[]> => [
      { id: "mistral-small-latest", supportedParameters: ["tools"] },
      {
        id: "mistral-large-latest",
        inputModalities: ["text", "image"],
        supportedParameters: ["tools", "reasoning"],
        contextLength: 262144,
      },
    ]);

    const route = await selectProviderForTask({
      settings,
      prompt: "Посмотри на скриншот",
      requirements: {
        inputModalities: ["image"],
        requiredParameters: ["tools"],
      },
      fetchModels,
      fetchModelCapabilities,
    });

    expect(route).toMatchObject({
      connection: { id: "active", apiType: "openai-compatible" },
      model: "mistral-large-latest",
      method: "automatic",
    });
    expect(fetchModelCapabilities).toHaveBeenCalledOnce();
    expect(fetchModels).not.toHaveBeenCalled();
  });

  it("routes local LM Studio image requests only to models with explicit vision and tool support", async () => {
    const settings = createSettings({
      apiType: "openai-compatible",
      apiBaseUrl: "http://localhost:1234/v1",
      apiKey: "",
      model: "text-model",
      apiProfiles: [],
    });
    const fetchModels = vi.fn();
    const fetchModelCapabilities = vi.fn(async (): Promise<ApiModelMetadata[]> => [
      { id: "text-model", contextLength: 32768 },
      {
        id: "vision-model",
        inputModalities: ["text", "image"],
        supportedParameters: ["tools"],
        contextLength: 262144,
      },
    ]);

    const route = await selectProviderForTask({
      settings,
      prompt: "Посмотри на скриншот",
      requirements: {
        inputModalities: ["image"],
        requiredParameters: ["tools"],
      },
      fetchModels,
      fetchModelCapabilities,
    });

    expect(route).toMatchObject({
      connection: { id: "active", apiType: "openai-compatible" },
      model: "vision-model",
      method: "automatic",
    });
    expect(fetchModelCapabilities).toHaveBeenCalledOnce();
    expect(fetchModels).not.toHaveBeenCalled();
  });

  it("routes local Ollama image requests only to models with explicit vision and tool capabilities", async () => {
    const settings = createSettings({
      apiType: "openai-compatible",
      apiBaseUrl: "http://localhost:11434/v1",
      apiKey: "",
      model: "text-model:latest",
      apiProfiles: [],
    });
    const fetchModels = vi.fn();
    const fetchModelCapabilities = vi.fn(async (): Promise<ApiModelMetadata[]> => [
      {
        id: "text-model:latest",
        contextLength: 32768,
      },
      {
        id: "vision-model:latest",
        inputModalities: ["text", "image"],
        supportedParameters: ["tools", "reasoning"],
        contextLength: 65536,
      },
    ]);

    const route = await selectProviderForTask({
      settings,
      prompt: "Посмотри на скриншот",
      requirements: {
        inputModalities: ["image"],
        requiredParameters: ["tools"],
      },
      fetchModels,
      fetchModelCapabilities,
    });

    expect(route).toMatchObject({
      connection: { id: "active", apiType: "openai-compatible" },
      model: "vision-model:latest",
      method: "automatic",
    });
    expect(fetchModelCapabilities).toHaveBeenCalledOnce();
    expect(fetchModels).not.toHaveBeenCalled();
  });

  it("routes Cloudflare Workers AI image requests only to a model with catalogued image and tool support", async () => {
    const accountId = "023e105f4ecef8ad9ca31a8372d0c353";
    const settings = createSettings({
      apiType: "openai-compatible",
      apiBaseUrl: `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/v1`,
      apiKey: "cloudflare-secret",
      model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
      apiProfiles: [],
    });
    const fetchModels = vi.fn();
    const fetchModelCapabilities = vi.fn(async (): Promise<ApiModelMetadata[]> => [
      {
        id: "@cf/meta/llama-3.2-11b-vision-instruct",
        inputModalities: ["text", "image"],
        supportedParameters: ["tools"],
      },
      {
        id: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
        inputModalities: ["text"],
        supportedParameters: ["tools"],
      },
    ]);

    const route = await selectProviderForTask({
      settings,
      prompt: "Проанализируй приложенный скриншот и исправь интерфейс",
      requirements: {
        inputModalities: ["image"],
        requiredParameters: ["tools"],
      },
      fetchModels,
      fetchModelCapabilities,
    });

    expect(route).toMatchObject({
      connection: { id: "active", name: "Cloudflare Workers AI" },
      model: "@cf/meta/llama-3.2-11b-vision-instruct",
      method: "automatic",
    });
    expect(fetchModelCapabilities).toHaveBeenCalledOnce();
    expect(fetchModels).not.toHaveBeenCalled();
  });

  it("requires OpenRouter to explicitly advertise image and tool support before routing", async () => {
    const settings = createSettings({
      apiType: "openai-compatible",
      apiBaseUrl: "https://openrouter.ai/api",
      apiKey: "openrouter-secret",
      model: "openrouter/auto",
      apiProfiles: [],
    });
    const fetchModels = vi.fn(async () => ["should-not-be-requested"]);
    const fetchModelCapabilities = vi.fn(async (): Promise<ApiModelMetadata[]> => [
      {
        id: "meta-llama/llama-3.3-70b",
        inputModalities: ["text"],
        supportedParameters: ["tools"],
      },
      {
        id: "anthropic/claude-sonnet-4",
        inputModalities: ["text", "image"],
        supportedParameters: [],
      },
      {
        id: "openai/gpt-4.1-mini",
        inputModalities: ["text", "image"],
        supportedParameters: ["tools"],
      },
    ]);

    const route = await selectProviderForTask({
      settings,
      prompt: "Посмотри на скриншот и исправь интерфейс",
      requirements: {
        inputModalities: ["image"],
        requiredParameters: ["tools"],
      },
      fetchModels,
      fetchModelCapabilities,
    });

    expect(route?.model).toBe("openai/gpt-4.1-mini");
    expect(fetchModelCapabilities).toHaveBeenCalledOnce();
    expect(fetchModels).not.toHaveBeenCalled();
  });

  it("routes image and PDF requests to Anthropic when its official catalogue verifies support", async () => {
    const settings = createSettings({
      apiType: "anthropic",
      apiBaseUrl: "https://api.anthropic.com",
      apiKey: "anthropic-secret",
      model: "claude-opus-5-5",
      apiProfiles: [],
    });
    const fetchModels = vi.fn();
    const fetchModelCapabilities = vi.fn(async (): Promise<ApiModelMetadata[]> => [
      {
        id: "claude-opus-5-5",
        inputModalities: ["image", "file"],
        supportedParameters: ["tools", "reasoning"],
        contextLength: 200000,
      },
    ]);

    const route = await selectProviderForTask({
      settings,
      prompt: "Изучи PDF и скриншот, затем исправь проект",
      requirements: {
        inputModalities: ["image", "file"],
        requiredParameters: ["tools"],
      },
      fetchModels,
      fetchModelCapabilities,
    });

    expect(route).toMatchObject({
      connection: { id: "active", apiType: "anthropic" },
      model: "claude-opus-5-5",
      method: "automatic",
    });
    expect(fetchModelCapabilities).toHaveBeenCalledOnce();
    expect(fetchModelCapabilities).toHaveBeenCalledWith(
      "anthropic",
      "https://api.anthropic.com",
      "anthropic-secret",
      undefined,
    );
    expect(fetchModels).not.toHaveBeenCalled();
  });

  it("does not route Anthropic models whose catalogue does not confirm image support", async () => {
    const settings = createSettings({
      apiType: "anthropic",
      apiBaseUrl: "https://api.anthropic.com",
      apiKey: "anthropic-secret",
      model: "claude-haiku-5",
      apiProfiles: [],
    });
    await expect(selectProviderForTask({
      settings,
      prompt: "Посмотри на изображение",
      requirements: { inputModalities: ["image"], requiredParameters: ["tools"] },
      fetchModelCapabilities: vi.fn(async (): Promise<ApiModelMetadata[]> => [
        { id: "claude-haiku-5", supportedParameters: ["tools"] },
      ]),
    })).rejects.toThrow("could not verify a connected model");
  });

  it("does not treat missing OpenRouter capability metadata as support", async () => {
    const settings = createSettings({
      apiType: "openai-compatible",
      apiBaseUrl: "https://openrouter.ai/api",
      apiKey: "openrouter-secret",
      model: "openrouter/auto",
    });

    const fetchModels = vi.fn(async () => ["qwen-plus"]);
    await expect(selectProviderForTask({
      settings,
      prompt: "Обработай приложенное изображение",
      requirements: { inputModalities: ["image"] },
      fetchModels,
      fetchModelCapabilities: vi.fn(async (): Promise<ApiModelMetadata[]> => [
        { id: "vendor/model-with-undocumented-capabilities" },
      ]),
    })).rejects.toThrow(
      "could not verify a connected model that supports the required input modality and tools",
    );
    // A non-OpenRouter profile with unknown capability metadata must not become
    // an unverified fallback when the request uses capability-aware routing.
    expect(fetchModels).not.toHaveBeenCalled();
  });

  it("resolves a Kilo OAuth credential before routing without an API key in settings", async () => {
    const settings = createSettings({
      apiType: "openai-compatible",
      apiBaseUrl: "https://ai-gateway.kilo.ai/api/v1",
      apiKey: "",
      model: "",
      authMode: "kiloOAuth",
      apiProfiles: [],
    });
    const resolveKiloOAuthAccessToken = vi.fn(async () => "kilo-access-token-for-tests");
    const route = await selectProviderForTask({
      settings,
      prompt: "Сделай код компонента",
      resolveKiloOAuthAccessToken,
      fetchModels: vi.fn(async (apiType: ApiType, baseUrl: string, key: string) => {
        expect(apiType).toBe("openai-compatible");
        expect(baseUrl).toBe("https://ai-gateway.kilo.ai/api/v1");
        expect(key).toBe("kilo-access-token-for-tests");
        return ["qwen3-coder-480b"];
      }),
    });

    expect(route).toMatchObject({
      connection: {
        id: "active",
        authMode: "kiloOAuth",
        apiKey: "kilo-access-token-for-tests",
      },
      model: "qwen3-coder-480b",
      method: "automatic",
    });
    expect(resolveKiloOAuthAccessToken).toHaveBeenCalledOnce();
  });

  it("chooses a stronger coding model from another saved provider", async () => {
    const fetchModels = vi.fn(async (_apiType: ApiType, baseUrl: string) =>
      baseUrl.includes("openai")
        ? ["gpt-4.1", "gpt-4.1-mini"]
        : ["qwen3-coder-480b", "qwen3-embedding"],
    );

    const route = await selectProviderForTask({
      settings: createSettings(),
      prompt: "Сделай код компонента React",
      fetchModels,
    });

    expect(route).toMatchObject({
      connection: { id: "qwen-profile", name: "Qwen Cloud" },
      model: "qwen3-coder-480b",
      method: "automatic",
      task: "coding",
    });
    expect(fetchModels).toHaveBeenCalledTimes(2);
  });

  it("blocks manual OpenRouter requests when the per-key spend limit is exhausted", async () => {
    const fetchOpenRouterKeyLimits = vi.fn(async () => ({
      limitRemaining: 0,
      limitReset: "monthly",
      effectiveBudget: null,
    }));
    await expect(selectProviderForTask({
      settings: createSettings({
        apiType: "openai-compatible",
        apiBaseUrl: "https://openrouter.ai/api",
        apiKey: "openrouter-test-key",
        model: "openai/gpt-4.1",
        modelSelectionMode: "manual",
        apiProfiles: [],
      }),
      prompt: "Сделай задачу",
      fetchOpenRouterKeyLimits,
    })).rejects.toMatchObject({
      statusCode: 402,
      retryable: false,
      providerBudgetExceeded: true,
      message: expect.stringContaining("лимит API-ключа исчерпан"),
    });
    expect(fetchOpenRouterKeyLimits).toHaveBeenCalledOnce();
  });

  it("blocks requests when an enforced workspace budget is exhausted even if the key limit remains", async () => {
    await expect(selectProviderForTask({
      settings: createSettings({
        apiType: "openai-compatible",
        apiBaseUrl: "https://openrouter.ai/api",
        apiKey: "openrouter-test-key",
        model: "openai/gpt-4.1",
        modelSelectionMode: "manual",
        apiProfiles: [],
      }),
      prompt: "Сделай задачу",
      fetchOpenRouterKeyLimits: vi.fn(async () => ({
        limitRemaining: 12,
        effectiveBudget: { scope: "workspace_member", remainingUsd: 0 },
      })),
    })).rejects.toMatchObject({
      statusCode: 402,
      retryable: false,
      providerBudgetExceeded: true,
      message: expect.stringContaining("workspace_member"),
    });
  });

  it("fails open when OpenRouter budget inspection is temporarily unavailable", async () => {
    const route = await selectProviderForTask({
      settings: createSettings({
        apiType: "openai-compatible",
        apiBaseUrl: "https://openrouter.ai/api",
        apiKey: "openrouter-test-key",
        model: "openai/gpt-4.1",
        modelSelectionMode: "manual",
        apiProfiles: [],
      }),
      prompt: "Сделай задачу",
      fetchOpenRouterKeyLimits: vi.fn(async () => {
        throw new Error("temporary network failure");
      }),
    });
    expect(route).toMatchObject({
      connection: { apiBaseUrl: "https://openrouter.ai/api", apiType: "openai-compatible" },
      model: "openai/gpt-4.1",
      method: "manual",
    });
  });

  it("routes around an exhausted OpenRouter key to another available provider", async () => {
    const settings = createSettings({
      apiType: "openai-compatible",
      apiBaseUrl: "https://openrouter.ai/api",
      apiKey: "openrouter-test-key",
      model: "openai/gpt-4.1",
    });
    const fetchModels = vi.fn(async (_apiType: ApiType, baseUrl: string) =>
      baseUrl.includes("qwen.example.com") ? ["qwen-plus"] : ["openai/gpt-4.1"],
    );
    const route = await selectProviderForTask({
      settings,
      prompt: "Объясни архитектуру",
      fetchModels,
      fetchOpenRouterKeyLimits: vi.fn(async () => ({
        limitRemaining: 0,
        effectiveBudget: null,
      })),
    });

    expect(route).toMatchObject({
      connection: { id: "qwen-profile", name: "Qwen Cloud" },
      model: "qwen-plus",
      selectionReason: "failover",
      excludedProviders: [{ providerName: "OpenRouter", reason: "budget_exhausted" }],
    });
    expect(fetchModels.mock.calls.map((call) => call[1]))
      .not.toContain("https://openrouter.ai/api");
  });

  it("keeps the active provider in manual mode", async () => {
    const fetchModels = vi.fn(async () => ["qwen3-coder-480b"]);
    const route = await selectProviderForTask({
      settings: createSettings({ modelSelectionMode: "manual" }),
      prompt: "Сделай код компонента React",
      fetchModels,
    });

    expect(route).toMatchObject({
      connection: { id: "active", apiType: "openai" },
      model: "gpt-4.1",
      method: "manual",
      selectionReason: "manual",
      excludedProviders: [],
    });
    expect(fetchModels).not.toHaveBeenCalled();
  });

  it("explains when there is no configured provider connection", async () => {
    const settings = createSettings({
      apiKey: "",
      apiBaseUrl: "",
      model: "",
      apiProfiles: [],
    });

    await expect(selectProviderForTask({
      settings,
      prompt: "Привет",
      fetchModels: vi.fn(),
    })).rejects.toMatchObject({ statusCode: 400, retryable: false });
  });

  it("ignores remote connections without credentials", async () => {
    const settings = createSettings({
      apiKey: "",
      apiProfiles: [
        {
          id: "empty-profile",
          name: "Без ключа",
          apiType: "openai-compatible",
          apiBaseUrl: "https://api.example.com/v1",
          apiKey: "",
          model: "model-a",
        },
      ],
    });

    expect(getRoutableProviderConnections(settings)).toEqual([]);
    await expect(selectProviderForTask({
      settings,
      prompt: "Привет",
      fetchModels: vi.fn(),
    })).rejects.toMatchObject({ statusCode: 400, retryable: false });
  });

  it("does not route to a saved profile whose catalogue request fails", async () => {
    const settings = createSettings({
      model: "",
      apiProfiles: [
        {
          id: "unauthorized-profile",
          name: "Unavailable profile",
          apiType: "openai-compatible",
          apiBaseUrl: "https://profile.example.com/v1",
          apiKey: "invalid-secret",
          model: "qwen3-coder-480b",
        },
      ],
    });

    await expect(selectProviderForTask({
      settings,
      prompt: "Сделай код компонента",
      fetchModels: vi.fn(async () => {
        throw new Error("unauthorized");
      }),
    })).rejects.toMatchObject({
      statusCode: 503,
      retryable: true,
    });
  });

  it("falls back to the saved model when the catalogue is unavailable", async () => {
    const route = await selectProviderForTask({
      settings: createSettings({ apiProfiles: [] }),
      prompt: "Объясни архитектуру",
      fetchModels: vi.fn(async () => {
        throw new Error("provider unavailable");
      }),
    });

    expect(route).toMatchObject({
      connection: { id: "active" },
      model: "gpt-4.1",
      method: "fallback",
      task: "reasoning",
    });
  });

  it("deduplicates the active connection and its saved copy", () => {
    const settings = createSettings({
      apiProfiles: [
        {
          id: "same-openai",
          name: "OpenAI copy",
          apiType: "openai",
          apiBaseUrl: "https://api.openai.com/",
          apiKey: "active-secret",
          model: "gpt-4.1",
        },
      ],
    });

    expect(getRoutableProviderConnections(settings)).toHaveLength(1);
  });

  it("prefers a catalogue-backed route over a stronger-looking saved fallback", async () => {
    const settings = createSettings({
      apiProfiles: [
        {
          id: "stale-qwen-profile",
          name: "Qwen saved fallback",
          apiType: "openai-compatible",
          apiBaseUrl: "https://qwen.example.com/v1",
          apiKey: "qwen-secret",
          model: "qwen3-coder-480b",
        },
      ],
    });
    const fetchModels = vi.fn(async (_apiType: ApiType, baseUrl: string) => {
      if (baseUrl.includes("openai")) return ["gpt-4.1-mini"];
      throw new Error("profile catalogue unavailable");
    });

    const route = await selectProviderForTask({
      settings,
      prompt: "Сделай код компонента React",
      fetchModels,
    });

    expect(route).toMatchObject({
      connection: { id: "active" },
      model: "gpt-4.1-mini",
      method: "automatic",
    });
  });

  it("skips an active provider with rejected credentials and uses a saved fallback", async () => {
    const settings = createSettings({
      apiProfiles: [
        {
          id: "saved-fallback",
          name: "Saved fallback",
          apiType: "openai-compatible",
          apiBaseUrl: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
          apiKey: "saved-secret",
          model: "gpt-4.1",
        },
      ],
    });
    const fetchModels = vi.fn(async () => {
      throw new Error("HTTP 401");
    });

    const route = await selectProviderForTask({
      settings,
      prompt: "Объясни архитектуру проекта",
      fetchModels,
      now: () => 1_000,
    });

    expect(route).toMatchObject({
      connection: { id: "saved-fallback" },
      model: "gpt-4.1",
      method: "fallback",
      selectionReason: "failover",
      excludedProviders: [
        {
          providerName: "OpenAI",
          reason: "authentication",
          failureKind: "auth",
        },
      ],
    });
    expect(fetchModels).toHaveBeenCalledOnce();

    // The failed active connection is cooled down. A later selection uses
    // the already-known fallback without probing the rejected credentials again.
    const retryCatalog = vi.fn(async () => ["gpt-4.1"]);
    const retryRoute = await selectProviderForTask({
      settings,
      prompt: "Объясни архитектуру проекта",
      fetchModels: retryCatalog,
      now: () => 1_001,
    });
    expect(retryRoute?.connection.id).toBe("saved-fallback");
    expect(retryCatalog).not.toHaveBeenCalled();
  });

  it("does not use the active saved model after its catalogue rejects credentials", async () => {
    await expect(selectProviderForTask({
      settings: createSettings({ apiProfiles: [] }),
      prompt: "Объясни архитектуру проекта",
      fetchModels: vi.fn(async () => {
        throw new Error("HTTP 401");
      }),
      now: () => 1_000,
    })).rejects.toMatchObject({
      statusCode: 503,
      retryable: true,
    });
  });

  it("routes the next attempt to a healthy provider after a real provider failure", async () => {
    const settings = createSettings();
    const failingCatalogue = vi.fn(async (_apiType: ApiType, baseUrl: string) => {
      if (baseUrl.includes("qwen")) throw Object.assign(new Error("network timeout"), { status: 503 });
      return ["gpt-4.1"];
    });
    const firstRoute = await selectProviderForTask({
      settings,
      prompt: "Сделай код компонента",
      fetchModels: failingCatalogue,
    });

    expect(firstRoute?.connection.id).toBe("active");
    recordProviderConnectionFailure(firstRoute!.connection, "server", 1_000);

    const retryRoute = await selectProviderForTask({
      settings,
      prompt: "Сделай код компонента",
      fetchModels: vi.fn(async () => ["qwen3-coder-480b"]),
      now: () => 1_001,
    });

    expect(retryRoute).toMatchObject({
      connection: { id: "qwen-profile" },
      model: "qwen3-coder-480b",
      method: "automatic",
      selectionReason: "failover",
      excludedProviders: [
        {
          providerName: "OpenAI",
          reason: "cooldown",
          failureKind: "server",
        },
      ],
    });
  });

  it("does not silently fall back to a failed provider when no route is usable", async () => {
    const settings = createSettings({
      model: "",
      apiProfiles: [
        {
          id: "unavailable-profile",
          name: "Unavailable profile",
          apiType: "openai-compatible",
          apiBaseUrl: "https://profile.example.com/v1",
          apiKey: "profile-secret",
          model: "",
        },
      ],
    });

    await expect(selectProviderForTask({
      settings,
      prompt: "Сделай код компонента",
      fetchModels: vi.fn(async () => {
        throw new Error("provider unavailable");
      }),
    })).rejects.toMatchObject({
      statusCode: 503,
      retryable: true,
    });
  });

  it("does not probe any provider while all connection cooldowns are active", async () => {
    const settings = createSettings();
    const [active, profile] = getRoutableProviderConnections(settings);
    recordProviderConnectionFailure(active, "server", 1_000);
    recordProviderConnectionFailure(profile, "rate_limit", 1_000);
    const fetchModels = vi.fn(async () => ["gpt-4.1"]);

    await expect(selectProviderForTask({
      settings,
      prompt: "Сделай код компонента",
      fetchModels,
      now: () => 1_001,
    })).rejects.toMatchObject({
      statusCode: 503,
      retryable: true,
      retryAfterMs: 59_999,
    });
    expect(fetchModels).not.toHaveBeenCalled();
  });

  it("reconsiders a provider after its cooldown has expired", async () => {
    const settings = createSettings({ apiProfiles: [] });
    const [active] = getRoutableProviderConnections(settings);
    recordProviderConnectionFailure(active, "server", 1_000);

    const fetchModels = vi.fn(async () => ["gpt-4.1"]);
    const route = await selectProviderForTask({
      settings,
      prompt: "Объясни архитектуру",
      fetchModels,
      now: () => 91_001,
    });

    expect(route).toMatchObject({
      connection: { id: "active" },
      method: "automatic",
    });
    expect(fetchModels).toHaveBeenCalledTimes(1);
  });

  it("does not suppress manual provider selection after a failure", async () => {
    const settings = createSettings({ modelSelectionMode: "manual" });
    const active = getRoutableProviderConnections(settings)[0];
    recordProviderConnectionFailure(active, "auth", 1_000);

    const route = await selectProviderForTask({
      settings,
      prompt: "Continue",
      now: () => 1_001,
    });

    expect(route).toMatchObject({
      connection: { id: "active" },
      method: "manual",
    });
  });

  it("clears a provider cooldown after a successful run", async () => {
    const settings = createSettings({ apiProfiles: [] });
    const active = getRoutableProviderConnections(settings)[0];
    recordProviderConnectionFailure(active, "auth", 1_000);
    recordProviderConnectionSuccess(active);

    const route = await selectProviderForTask({
      settings,
      prompt: "Объясни архитектуру",
      fetchModels: vi.fn(async () => ["gpt-4.1"]),
      now: () => 1_001,
    });
    expect(route?.connection.id).toBe("active");
  });

  it("keeps profiles with different fallback models at the same endpoint", async () => {
    const settings = createSettings({
      model: "",
      apiBaseUrl: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
      apiType: "openai-compatible",
      apiKey: "shared-secret",
      apiProfiles: [
        {
          id: "qwen-saved-model",
          name: "Qwen saved model",
          apiType: "openai-compatible",
          apiBaseUrl: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
          apiKey: "shared-secret",
          model: "qwen-plus",
        },
      ],
    });

    const connections = getRoutableProviderConnections(settings);
    expect(connections).toHaveLength(2);

    const route = await selectProviderForTask({
      settings,
      prompt: "Объясни архитектуру",
      fetchModels: vi.fn(),
    });
    expect(route).toMatchObject({
      connection: { id: "qwen-saved-model", name: "Qwen saved model" },
      model: "qwen-plus",
      method: "fallback",
    });
  });

  it("limits simultaneous provider catalogue requests", async () => {
    const settings = createSettings({
      apiProfiles: Array.from({ length: 8 }, (_, index) => ({
        id: `provider-${index}`,
        name: `Provider ${index}`,
        apiType: "openai-compatible" as const,
        apiBaseUrl: `https://provider-${index}.example.com/v1`,
        apiKey: `secret-${index}`,
        model: `model-${index}`,
      })),
    });
    let active = 0;
    let peak = 0;
    const fetchModels = vi.fn(async () => {
      active += 1;
      peak = Math.max(peak, active);
      await Promise.resolve();
      active -= 1;
      return ["gpt-4.1"];
    });

    await selectProviderForTask({
      settings,
      prompt: "Сделай код компонента",
      fetchModels,
    });

    expect(fetchModels).toHaveBeenCalledTimes(9);
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(4);
  });

  it("aborts pending catalogue requests when the route is cancelled", async () => {
    const controller = new AbortController();
    const settings = createSettings({
      apiProfiles: Array.from({ length: 5 }, (_, index) => ({
        id: `provider-${index}`,
        name: `Provider ${index}`,
        apiType: "openai-compatible" as const,
        apiBaseUrl: `https://cancel-provider-${index}.example.com/v1`,
        apiKey: `secret-${index}`,
        model: `model-${index}`,
      })),
    });
    let started = 0;
    const fetchModels = vi.fn(
      (_apiType: ApiType, _baseUrl: string, _key: string, signal?: AbortSignal) =>
        new Promise<string[]>((_resolve, reject) => {
          started += 1;
          signal?.addEventListener(
            "abort",
            () => reject(new DOMException("Aborted", "AbortError")),
            { once: true },
          );
        }),
    );

    const fetchOpenRouterKeyLimits = vi.fn();
    const routePromise = selectProviderForTask({
      settings,
      prompt: "Сделай код компонента",
      fetchModels,
      fetchOpenRouterKeyLimits,
      signal: controller.signal,
    });
    await Promise.resolve();
    expect(started).toBe(4);
    expect(fetchOpenRouterKeyLimits).not.toHaveBeenCalled();

    controller.abort();
    await expect(routePromise).rejects.toMatchObject({ name: "AbortError" });
  });

  it("reuses recently fetched catalogues without persisting credentials", async () => {
    const fetchModels = vi.fn(async () => ["gpt-4.1"]);
    const settings = createSettings({ apiProfiles: [] });

    await selectProviderForTask({
      settings,
      prompt: "Расскажи о NOVA",
      fetchModels,
      now: () => 10_000,
    });
    await selectProviderForTask({
      settings,
      prompt: "Объясни проект",
      fetchModels,
      now: () => 11_000,
    });

    expect(fetchModels).toHaveBeenCalledTimes(1);
  });
});
