import { afterEach, describe, expect, it, vi } from "vitest";

const rejectedUserInfo = ["user", "pass"].join(":") + "@";
import {
  API_PROVIDER_PRESETS,
  CLOUDFLARE_WORKERS_AI_BASE_URL_TEMPLATE,
  defaultModelForApiType,
  inferModelTaskFromPrompt,
  recommendModel,
  selectModelForTask,
  detectApiTypeForBaseUrl,
  testModelConnection,
  DEFAULT_OPENAI_MODEL,
  fetchModelList,
  fetchOpenRouterModelCatalog,
  fetchAnthropicModelCatalog,
  parseAnthropicModelCatalog,
  isAnthropicBaseUrl,
  fetchCloudflareWorkersAIModelCatalog,
  fetchOllamaModelCatalog,
  parseOllamaModelCapabilities,
  fetchLMStudioModelCatalog,
  parseLMStudioModelCatalog,
  fetchMistralModelCatalog,
  parseMistralModelCatalog,
  isMistralBaseUrl,
  fetchDeepInfraModelCatalog,
  parseDeepInfraModelCatalog,
  isDeepInfraBaseUrl,
  supportsModelCapabilityCatalog,
  fetchOpenRouterKeyLimits,
  parseOpenRouterKeyLimits,
  isOpenRouterBaseUrl,
  isApiKeyOptional,
  MODEL_LIST_LIMITS,
  resolveBaseURL,
  buildCloudflareWorkersAIBaseUrl,
  getCloudflareWorkersAIAccountId,
  isCloudflareWorkersAIBaseUrl,
  supportsModelCatalog,
} from "./provider-config";

describe("provider config helpers", () => {
  it("detects known provider protocols from an API base URL", () => {
    expect(detectApiTypeForBaseUrl("https://api.anthropic.com")).toBe("anthropic");
    expect(detectApiTypeForBaseUrl("https://generativelanguage.googleapis.com/v1beta")).toBe("google");
    expect(detectApiTypeForBaseUrl("https://api.openai.com/v1")).toBe("openai");
    expect(detectApiTypeForBaseUrl("https://api.groq.com/openai/v1")).toBe("openai-compatible");
    expect(detectApiTypeForBaseUrl("not a url")).toBeNull();
  });

  it("tests generation through an OpenAI-compatible model endpoint", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ message: { content: "работает" } }],
    }), { status: 200, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(testModelConnection(
      "openai-compatible", "https://api.example.com/v1", "test-key", "sample-model",
    )).resolves.toBe("работает");

    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.example.com/v1/chat/completions",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ Authorization: "Bearer test-key" }),
      }),
    );
  });

  it("sends Google test-generation API keys only in the x-goog-api-key header", async () => {
    let capturedUrl = "";
    let capturedHeaders = new Headers();
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedHeaders = new Headers(init?.headers);
      return Response.json({
        candidates: [{ content: { parts: [{ text: "работает" }] } }],
      });
    }));

    await expect(testModelConnection(
      "google",
      "https://generativelanguage.googleapis.com",
      "private-key",
      "gemini-test",
    )).resolves.toBe("работает");
    expect(capturedUrl).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent");
    expect(capturedUrl).not.toContain("private-key");
    expect(capturedHeaders.get("x-goog-api-key")).toBe("private-key");
  });

  it("rejects a successful HTTP response that contains no generated model text", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ choices: [] }), { status: 200 }),
    ));
    await expect(testModelConnection(
      "openai-compatible", "https://api.example.com/v1", "test-key", "sample-model",
    )).rejects.toThrow("empty response");
  });


  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("provides verified endpoints for the requested hosted providers", () => {
    expect(API_PROVIDER_PRESETS.find((preset) => preset.id === "sambanova")?.baseUrl).toBe("https://api.sambanova.ai/v1");
    expect(API_PROVIDER_PRESETS.find((preset) => preset.id === "zai")?.baseUrl).toBe("https://api.z.ai/api/paas/v4");
    expect(API_PROVIDER_PRESETS.find((preset) => preset.id === "qwen-model-studio")?.baseUrl).toBe("https://dashscope-intl.aliyuncs.com/compatible-mode/v1");
    expect(API_PROVIDER_PRESETS.find((preset) => preset.id === "kilo")).toMatchObject({
      baseUrl: "https://ai-gateway.kilo.ai/api/v1",
      apiKeyUrl: "https://app.kilo.ai/profile",
    });
    expect(API_PROVIDER_PRESETS.find((preset) => preset.id === "zro-moonmath")?.baseUrl).toBe("https://zro.moonmath.ai/v1");
    expect(API_PROVIDER_PRESETS.find((preset) => preset.id === "huggingface")).toMatchObject({
      baseUrl: "https://router.huggingface.co/v1",
      apiKeyUrl: "https://huggingface.co/settings/tokens",
    });
    expect(API_PROVIDER_PRESETS.find((preset) => preset.id === "together")).toMatchObject({
      baseUrl: "https://api.together.ai/v1",
      apiKeyUrl: "https://api.together.ai/settings/projects/~current/api-keys",
    });
    expect(API_PROVIDER_PRESETS.find((preset) => preset.id === "fireworks")?.baseUrl).toBe("https://api.fireworks.ai/inference/v1");
    expect(API_PROVIDER_PRESETS.find((preset) => preset.id === "deepinfra")).toMatchObject({
      baseUrl: "https://api.deepinfra.com/v1/openai",
      apiKeyUrl: "https://deepinfra.com/dash/keys",
    });
    expect(API_PROVIDER_PRESETS.find((preset) => preset.id === "together")?.hint).toMatch(/покупк.*кредитов/i);
    expect(API_PROVIDER_PRESETS.find((preset) => preset.id === "nvidia-nim")?.baseUrl).toBe("https://integrate.api.nvidia.com/v1");
    expect(API_PROVIDER_PRESETS.find((preset) => preset.id === "arena")).toMatchObject({
      baseUrl: "https://api.arena.ai/v1",
      apiKeyUrl: "https://platform.arena.ai/dashboard/keys",
      defaultModel: "arena-auto",
    });
    expect(API_PROVIDER_PRESETS.find((preset) => preset.id === "cerebras")?.baseUrl).toBe("https://api.cerebras.ai/v1");
    expect(API_PROVIDER_PRESETS.find((preset) => preset.id === "chutes")).toMatchObject({
      baseUrl: "https://llm.chutes.ai/v1",
      apiKeyUrl: "https://chutes.ai/account/access/",
    });
    expect(API_PROVIDER_PRESETS.find((preset) => preset.id === "cohere")).toMatchObject({
      baseUrl: "https://api.cohere.ai/compatibility/v1",
      apiKeyUrl: "https://dashboard.cohere.com/api-keys",
    });
    expect(API_PROVIDER_PRESETS.find((preset) => preset.id === "opencode-console")?.baseUrl).toBe("https://opencode.ai/inference/openai/v1");
    expect(API_PROVIDER_PRESETS.find((preset) => preset.id === "cloudflare-workers-ai")?.baseUrl).toBe(CLOUDFLARE_WORKERS_AI_BASE_URL_TEMPLATE);
    expect(API_PROVIDER_PRESETS.some((preset) => preset.baseUrl.includes("YOUR_ACCOUNT_ID"))).toBe(false);
  });

  it("keeps all hosted provider endpoints intact when resolving the API base URL", () => {
    for (const id of ["sambanova", "zai", "qwen-model-studio", "kilo", "zro-moonmath", "huggingface", "together", "fireworks", "deepinfra", "nvidia-nim"] as const) {
      const preset = API_PROVIDER_PRESETS.find((item) => item.id === id);
      expect(preset).toBeDefined();
      expect(resolveBaseURL(preset!.baseUrl, "openai-compatible")).toBe(preset!.baseUrl);
    }
  });

  it("builds and validates the Cloudflare Workers AI account-specific URL", () => {
    const accountId = "023e105f4ecef8ad9ca31a8372d0c353";
    const baseUrl = buildCloudflareWorkersAIBaseUrl(accountId);
    expect(baseUrl).toBe(`https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/v1`);
    expect(isCloudflareWorkersAIBaseUrl(CLOUDFLARE_WORKERS_AI_BASE_URL_TEMPLATE)).toBe(true);
    expect(getCloudflareWorkersAIAccountId(CLOUDFLARE_WORKERS_AI_BASE_URL_TEMPLATE)).toBeNull();
    expect(getCloudflareWorkersAIAccountId(baseUrl)).toBe(accountId);
    expect(getCloudflareWorkersAIAccountId(baseUrl.replace("https://", "https://" + rejectedUserInfo))).toBeNull();
    expect(getCloudflareWorkersAIAccountId(baseUrl.replace("api.cloudflare.com", "api.cloudflare.com:8443"))).toBeNull();
    expect(getCloudflareWorkersAIAccountId(`${baseUrl}?token=not-allowed`)).toBeNull();
    expect(getCloudflareWorkersAIAccountId(`${baseUrl}#fragment`)).toBeNull();
    expect(isCloudflareWorkersAIBaseUrl(`${baseUrl}?debug=1`)).toBe(false);
    expect(supportsModelCatalog("openai-compatible", CLOUDFLARE_WORKERS_AI_BASE_URL_TEMPLATE)).toBe(false);
    expect(supportsModelCatalog("openai-compatible", baseUrl)).toBe(true);
    expect(buildCloudflareWorkersAIBaseUrl("not-an-account-id")).toBe(CLOUDFLARE_WORKERS_AI_BASE_URL_TEMPLATE);
  });

  it("uses OpenRouter's authenticated user catalogue and parses verified model capabilities", async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({
      data: [
        {
          id: "openai/gpt-4.1",
          architecture: { input_modalities: ["text", "image"], output_modalities: ["text"] },
          supported_parameters: ["tools", "reasoning"],
          context_length: 1047576,
          pricing: { prompt: "0.000002", completion: "0.000008" },
        },
        {
          id: "openrouter/auto",
          architecture: { input_modalities: ["text"] },
          supported_parameters: ["tools"],
          pricing: { prompt: "-1", completion: "-1" },
        },
        { id: "vendor/unknown-capabilities" },
        { id: "openai/gpt-4.1", architecture: { input_modalities: ["text"] } },
      ],
    }));
    vi.stubGlobal("fetch", fetchMock);

    expect(isOpenRouterBaseUrl("openai-compatible", "https://openrouter.ai/api")).toBe(true);
    expect(isOpenRouterBaseUrl("openai-compatible", "https://eu.openrouter.ai/api/v1/")).toBe(true);
    expect(isOpenRouterBaseUrl("openai-compatible", "https://openrouter.ai.evil.example/api")).toBe(false);
    expect(isOpenRouterBaseUrl("openai-compatible", "https://openrouter.ai:8443/api")).toBe(false);
    expect(isOpenRouterBaseUrl("openai-compatible", "https://" + rejectedUserInfo + "openrouter.ai/api")).toBe(false);
    expect(isOpenRouterBaseUrl("openai-compatible", "https://openrouter.ai/api?token=not-allowed")).toBe(false);
    expect(isOpenRouterBaseUrl("openai-compatible", "https://openrouter.ai/api#fragment")).toBe(false);
    expect(isOpenRouterBaseUrl("openai", "https://openrouter.ai/api")).toBe(false);

    await expect(fetchOpenRouterModelCatalog(
      "openai-compatible",
      "https://openrouter.ai/api",
      "openrouter-user-token",
    )).resolves.toEqual([
      {
        id: "openai/gpt-4.1",
        inputModalities: ["text", "image"],
        outputModalities: ["text"],
        supportedParameters: ["tools", "reasoning"],
        contextLength: 1047576,
        pricing: { prompt: "0.000002", completion: "0.000008" },
      },
      {
        id: "openrouter/auto",
        inputModalities: ["text"],
        supportedParameters: ["tools"],
        pricing: { prompt: "-1", completion: "-1" },
      },
      { id: "vendor/unknown-capabilities" },
    ]);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://openrouter.ai/api/v1/models/user",
      expect.objectContaining({
        headers: { Authorization: "Bearer openrouter-user-token" },
        signal: expect.any(AbortSignal),
      }),
    );
  });

  it("reads OpenRouter key limits and budgets without confusing them with account balance", async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({
      data: {
        label: "NOVA test key",
        limit: 50,
        limit_reset: "monthly",
        limit_remaining: 31.25,
        usage: 18.75,
        usage_daily: 2.5,
        usage_weekly: 6.75,
        usage_monthly: 18.75,
        effective_budget: {
          scope: "key_limit",
          limit_usd: 50,
          spend_usd: 18.75,
          remaining_usd: 31.25,
          reset_interval: "monthly",
          resets_at: "2027-01-01T00:00:00.000Z",
        },
        free_model_daily_requests: { used: 4, limit: 50, remaining: 46 },
      },
    }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchOpenRouterKeyLimits(
      "openai-compatible",
      "https://openrouter.ai/api",
      "openrouter-test-key",
    )).resolves.toMatchObject({
      label: "NOVA test key",
      limit: 50,
      limitReset: "monthly",
      limitRemaining: 31.25,
      usage: 18.75,
      usageDaily: 2.5,
      effectiveBudget: {
        scope: "key_limit",
        limitUsd: 50,
        spendUsd: 18.75,
        remainingUsd: 31.25,
        resetInterval: "monthly",
        resetsAt: "2027-01-01T00:00:00.000Z",
      },
      freeModelDailyRequests: { used: 4, limit: 50, remaining: 46 },
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://openrouter.ai/api/v1/key",
      expect.objectContaining({
        headers: { Authorization: "Bearer openrouter-test-key" },
      }),
    );
  });

  it("recognizes an unlimited OpenRouter key and never sends its token to a lookalike host", async () => {
    expect(parseOpenRouterKeyLimits({
      data: { limit: null, limit_remaining: null, usage: 12.5, effective_budget: null },
    })).toMatchObject({
      limit: null,
      limitRemaining: null,
      usage: 12.5,
      effectiveBudget: null,
    });

    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchOpenRouterKeyLimits(
      "openai-compatible",
      "https://openrouter.ai.attacker.example/api",
      "must-not-leak",
    )).rejects.toThrow("official OpenRouter");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("uses the OpenRouter account-scoped model list for the normal model picker", async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({
      data: [{ id: "openai/gpt-4.1", architecture: { input_modalities: ["text"] } }],
    }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchModelList(
      "openai-compatible",
      "https://openrouter.ai/api",
      "openrouter-user-token",
    )).resolves.toEqual(["openai/gpt-4.1"]);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://openrouter.ai/api/v1/models/user",
      expect.objectContaining({
        headers: { Authorization: "Bearer openrouter-user-token" },
      }),
    );
  });

  it("discovers Cloudflare Workers AI text-generation model slugs, not internal UUIDs", async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({
      result: [
        { id: "internal-uuid", name: "@cf/meta/llama-3.1-8b-instruct", task: { name: "Text Generation" } },
        { id: "another-uuid", name: "@cf/qwen/qwen3.8-27b", task: { name: "Text Generation" } },
      ],
      success: true,
    }));
    vi.stubGlobal("fetch", fetchMock);
    const accountId = "023e105f4ecef8ad9ca31a8372d0c353";
    await expect(fetchModelList(
      "openai-compatible",
      buildCloudflareWorkersAIBaseUrl(accountId),
      "cloudflare-token",
    )).resolves.toEqual(["@cf/meta/llama-3.1-8b-instruct", "@cf/qwen/qwen3.8-27b"]);
    expect(fetchMock).toHaveBeenCalledWith(
      `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/models/search?per_page=100&page=1&task=Text%20Generation&hide_experimental=true`,
      expect.objectContaining({ headers: { Authorization: "Bearer cloudflare-token" } }),
    );
  });

  it("reads Cloudflare Workers AI capability metadata in the documented OpenRouter marketplace format", async () => {
    const accountId = "023e105f4ecef8ad9ca31a8372d0c353";
    let capturedUrl = "";
    let capturedHeaders = new Headers();
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedHeaders = new Headers(init?.headers);
      return Response.json({
        data: [
          {
            id: "@cf/meta/llama-3.2-11b-vision-instruct",
            architecture: {
              input_modalities: ["text", "image"],
              output_modalities: ["text"],
            },
            supported_parameters: ["tools", "reasoning"],
            context_length: 128000,
          },
          {
            id: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
            architecture: { input_modalities: ["text"], output_modalities: ["text"] },
            supported_parameters: ["tools"],
            context_length: 131072,
          },
          {
            id: "@cf/meta/unknown-capabilities",
          },
        ],
      });
    }));

    expect(supportsModelCapabilityCatalog(
      "openai-compatible",
      buildCloudflareWorkersAIBaseUrl(accountId),
    )).toBe(true);
    expect(supportsModelCapabilityCatalog(
      "openai-compatible",
      "https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1",
    )).toBe(false);

    await expect(fetchCloudflareWorkersAIModelCatalog(
      "openai-compatible",
      buildCloudflareWorkersAIBaseUrl(accountId),
      "cloudflare-private-token",
    )).resolves.toEqual([
      {
        id: "@cf/meta/llama-3.2-11b-vision-instruct",
        inputModalities: ["text", "image"],
        outputModalities: ["text"],
        supportedParameters: ["tools", "reasoning"],
        contextLength: 128000,
      },
      {
        id: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
        inputModalities: ["text"],
        outputModalities: ["text"],
        supportedParameters: ["tools"],
        contextLength: 131072,
      },
      { id: "@cf/meta/unknown-capabilities" },
    ]);

    expect(capturedUrl).toBe(
      `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/models/search?per_page=100&page=1&task=Text%20Generation&hide_experimental=true&format=openrouter`,
    );
    expect(capturedUrl).not.toContain("cloudflare-private-token");
    expect(capturedHeaders.get("authorization")).toBe("Bearer cloudflare-private-token");
  });

  it("does not fetch Cloudflare model capabilities from an unverified endpoint", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchCloudflareWorkersAIModelCatalog(
      "openai-compatible",
      "https://api.cloudflare.com.evil.example/client/v4/accounts/023e105f4ecef8ad9ca31a8372d0c353/ai/v1",
      "key",
    )).resolves.toEqual([]);
    await expect(fetchCloudflareWorkersAIModelCatalog(
      "openai-compatible",
      "https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1",
      "key",
    )).resolves.toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("discovers Cohere models from its native model catalogue while using the compatibility inference URL", async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({
      models: [
        { name: "command-a-plus-05-2026", endpoints: ["chat"] },
        { name: "command-r7b-12-2024", endpoints: ["chat"] },
      ],
    }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchModelList(
      "openai-compatible",
      "https://api.cohere.ai/compatibility/v1",
      "cohere-token",
    )).resolves.toEqual(["command-a-plus-05-2026", "command-r7b-12-2024"]);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.cohere.ai/v1/models?endpoint=chat&page_size=1000",
      expect.objectContaining({ headers: { Authorization: "Bearer cohere-token" } }),
    );
  });

  it("uses manual model entry for Alibaba Model Studio endpoints", () => {
    expect(
      supportsModelCatalog(
        "openai-compatible",
        "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
      ),
    ).toBe(false);
    expect(
      supportsModelCatalog(
        "openai-compatible",
        "https://workspace.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1",
      ),
    ).toBe(false);
    expect(
      supportsModelCatalog(
        "openai-compatible",
        "https://ai-gateway.kilo.ai/api/v1",
      ),
    ).toBe(true);
    expect(
      supportsModelCatalog(
        "openai-compatible",
        "https://router.huggingface.co/v1",
      ),
    ).toBe(true);
    expect(
      supportsModelCatalog(
        "google",
        "https://generativelanguage.googleapis.com",
      ),
    ).toBe(true);
  });

  it("offers named cloud and local providers", () => {
    expect(API_PROVIDER_PRESETS.find((preset) => preset.id === "openai")).toMatchObject({
      label: "OpenAI", apiType: "openai", category: "cloud",
    });
    expect(API_PROVIDER_PRESETS.find((preset) => preset.id === "anthropic")).toMatchObject({
      label: "Claude", apiType: "anthropic", category: "cloud",
    });
    expect(API_PROVIDER_PRESETS.find((preset) => preset.id === "google")).toMatchObject({
      label: "Gemini", apiType: "google", category: "cloud",
      apiKeyUrl: "https://aistudio.google.com/apikey",
    });
    expect(API_PROVIDER_PRESETS.find((preset) => preset.id === "anthropic")?.apiKeyUrl)
      .toBe("https://platform.claude.com/settings/keys");
    expect(API_PROVIDER_PRESETS.find((preset) => preset.id === "ollama")).toMatchObject({
      label: "Ollama", category: "local",
    });
    expect(API_PROVIDER_PRESETS.find((preset) => preset.id === "lm-studio")).toMatchObject({
      label: "LM Studio", category: "local",
      setupUrl: "https://lmstudio.ai/download",
      modelLibraryUrl: "https://lmstudio.ai/models",
    });
    expect(API_PROVIDER_PRESETS.find((preset) => preset.id === "ollama")).toMatchObject({
      setupUrl: "https://ollama.com/download",
      modelLibraryUrl: "https://ollama.com/library",
    });
  });

  it.each([
    ["Сделай адаптивный сайт на React", "coding"],
    ["Поменяй цвет кнопки на чёрный", "coding"],
    ["Увеличь отступ и передвинь панель вправо", "coding"],
    ["Make the background black and move the panel", "coding"],
    ["Исправь баг в этом компоненте", "coding"],
    ["Проанализируй архитектуру и сравни компромиссы", "reasoning"],
    ["Объясни этот код и оцени риски", "reasoning"],
    ["Explain what this React component does", "reasoning"],
    ["Translate this paragraph into English", "fast"],
    ["Переведи кратко на английский", "fast"],
    ["Расскажи о возможностях NOVA", "general"],
  ] as const)("classifies the user request %s as %s", (prompt, expected) => {
    expect(inferModelTaskFromPrompt(prompt)).toBe(expected);
  });

  it("recommends the strongest chat model across provider-prefixed catalogues", () => {
    expect(recommendModel(
      ["anthropic/claude-3-5-haiku", "anthropic/claude-sonnet-4-5", "anthropic/claude-opus-4-5", "openai/text-embedding-3-large"],
      "openai-compatible",
    )).toBe("anthropic/claude-opus-4-5");
    expect(recommendModel(
      ["google/gemini-2.5-flash", "google/gemini-2.5-pro"],
      "openai-compatible",
    )).toBe("google/gemini-2.5-pro");
    expect(recommendModel(
      ["google/gemini-2.5-pro", "openai/gpt-4.1-mini"],
      "openai-compatible",
      "general",
    )).toBe("google/gemini-2.5-pro");
    expect(recommendModel(["text-embedding-3-large", "whisper-1"], "openai")).toBeNull();
  });

  it("switches model families for coding, reasoning, and fast tasks", () => {
    expect(recommendModel(
      ["anthropic/claude-sonnet-4-5", "qwen/qwen3-coder-480b", "google/gemini-2.5-pro"],
      "openai-compatible",
      "coding",
    )).toBe("qwen/qwen3-coder-480b");
    expect(recommendModel(
      ["anthropic/claude-opus-4-5", "openai/o3", "google/gemini-2.5-pro"],
      "openai-compatible",
      "reasoning",
    )).toBe("openai/o3");
    expect(recommendModel(
      ["anthropic/claude-sonnet-4-5", "anthropic/claude-3-5-haiku", "google/gemini-2.5-flash", "openai/gpt-4.1-mini"],
      "openai-compatible",
      "fast",
    )).toBe("openai/gpt-4.1-mini");
    expect(recommendModel(
      ["google/gemini-2.5-pro", "google/gemini-2.5-flash"],
      "google",
      "fast",
    )).toBe("google/gemini-2.5-flash");
  });

  it("falls back to the native Ollama model catalogue", async () => {
    const requests: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      requests.push(url);
      if (url.endsWith("/v1/models")) return new Response("Not found", { status: 404 });
      return Response.json({ models: [{ name: "qwen3:8b" }, { name: "llama3.2" }] });
    }));
    await expect(fetchModelList("openai-compatible", "http://localhost:11434", "")).resolves.toEqual([
      "llama3.2", "qwen3:8b",
    ]);
    expect(requests).toEqual([
      "http://localhost:11434/v1/models",
      "http://localhost:11434/api/tags",
    ]);
  });

  it("parses only explicit Ollama model capabilities and context length", () => {
    expect(parseOllamaModelCapabilities("gemma4:latest", {
      capabilities: ["completion", "vision", "tools"],
      thinking: { values: ["low", "medium", "high"], default: "medium" },
      model_info: { "gemma4.context_length": 131072 },
    })).toEqual({
      id: "gemma4:latest",
      inputModalities: ["text", "image"],
      supportedParameters: ["tools", "reasoning"],
      contextLength: 131072,
    });

    expect(parseOllamaModelCapabilities("thinking-off:latest", {
      capabilities: ["completion", "tools"],
      thinking: { values: ["off"], default: "off" },
    })).toEqual({
      id: "thinking-off:latest",
      supportedParameters: ["tools"],
    });

    expect(parseOllamaModelCapabilities("thinking-boolean:latest", {
      capabilities: ["completion"],
      thinking: { values: [false, true], default: false },
    })).toEqual({
      id: "thinking-boolean:latest",
      supportedParameters: ["reasoning"],
    });

    expect(parseOllamaModelCapabilities("llama3.2:latest", {
      capabilities: ["completion"],
      model_info: { "llama.context_length": 32768 },
    })).toEqual({
      id: "llama3.2:latest",
      contextLength: 32768,
    });

    expect(parseOllamaModelCapabilities("unknown:latest", {})).toEqual({
      id: "unknown:latest",
    });
  });

  it("discovers local Ollama per-model capabilities with bounded parallel requests", async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      requests.push({ url, init });
      if (url.endsWith("/api/tags")) {
        return Response.json({
          models: [{ name: "vision-model:latest" }, { name: "text-model:latest" }],
        });
      }
      const payload = JSON.parse(String(init?.body)) as { model: string };
      return Response.json(payload.model === "vision-model:latest"
        ? {
            capabilities: ["completion", "vision", "tools"],
            thinking: { values: ["low", "medium", "high"], default: "medium" },
            model_info: { "qwen.context_length": 65536 },
          }
        : {
            capabilities: ["completion"],
            model_info: { "llama.context_length": 32768 },
          });
    }));

    expect(supportsModelCapabilityCatalog(
      "openai-compatible",
      "http://localhost:11434/v1",
    )).toBe(true);
    expect(supportsModelCapabilityCatalog(
      "openai-compatible",
      "https://example.com:11434/v1",
    )).toBe(false);

    await expect(fetchOllamaModelCatalog(
      "openai-compatible",
      "http://localhost:11434/v1",
      "",
    )).resolves.toEqual([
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
    expect(requests[0]?.url).toBe("http://localhost:11434/api/tags");
    const detailRequests = requests.filter((request) => request.url.endsWith("/api/show"));
    expect(detailRequests).toHaveLength(2);
    expect(detailRequests[0]?.init?.method).toBe("POST");
    expect(detailRequests.map((request) => JSON.parse(String(request.init?.body)).model).sort())
      .toEqual(["text-model:latest", "vision-model:latest"]);
    expect(detailRequests.every((request) => !new Headers(request.init?.headers).has("authorization")))
      .toBe(true);
  });

  it("does not query Ollama native APIs for remote endpoints", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchOllamaModelCatalog(
      "openai-compatible",
      "https://remote.example.com:11434/v1",
      "",
    )).resolves.toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("parses LM Studio v1 model capabilities and excludes non-LLM models", () => {
    expect(parseLMStudioModelCatalog({
      models: [
        {
          type: "llm",
          key: "google/gemma-4-26b-a4b",
          max_context_length: 262144,
          capabilities: {
            vision: true,
            trained_for_tool_use: true,
            reasoning: { allowed_options: ["off", "on"], default: "on" },
          },
        },
        {
          type: "llm",
          key: "deepseek-r1",
          max_context_length: 131072,
          capabilities: {
            vision: false,
            trained_for_tool_use: true,
            reasoning: { allowed_options: ["on"], default: "on" },
          },
        },
        { type: "embedding", key: "nomic-embed", max_context_length: 2048 },
      ],
    })).toEqual([
      {
        id: "google/gemma-4-26b-a4b",
        inputModalities: ["text", "image"],
        supportedParameters: ["tools", "reasoning"],
        contextLength: 262144,
      },
      {
        id: "deepseek-r1",
        supportedParameters: ["tools", "reasoning"],
        contextLength: 131072,
      },
    ]);
  });

  it("reads LM Studio v1 capabilities only from the local endpoint and uses an optional bearer token", async () => {
    let capturedUrl = "";
    let capturedHeaders = new Headers();
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedHeaders = new Headers(init?.headers);
      return Response.json({
        models: [{
          type: "llm",
          key: "google/gemma-4-26b-a4b",
          max_context_length: 262144,
          capabilities: { vision: true, trained_for_tool_use: true },
        }],
      });
    }));

    expect(supportsModelCapabilityCatalog("openai-compatible", "http://localhost:1234/v1")).toBe(true);
    expect(supportsModelCapabilityCatalog("openai-compatible", "http://127.0.0.1:1234")).toBe(true);
    expect(supportsModelCapabilityCatalog("openai-compatible", "https://localhost:1234/v1")).toBe(false);
    expect(supportsModelCapabilityCatalog("openai-compatible", "http://remote.example:1234/v1")).toBe(false);
    expect(supportsModelCapabilityCatalog("openai-compatible", "http://localhost:4321/v1")).toBe(false);
    expect(supportsModelCapabilityCatalog("openai-compatible", "http://" + rejectedUserInfo + "localhost:11434/v1")).toBe(false);
    expect(supportsModelCapabilityCatalog("openai-compatible", "http://localhost:11434/v1?token=bad")).toBe(false);
    expect(supportsModelCapabilityCatalog("openai-compatible", "ftp://localhost:11434/v1")).toBe(false);

    await expect(fetchLMStudioModelCatalog(
      "openai-compatible",
      "http://localhost:1234/v1",
      "lm-studio-token",
    )).resolves.toEqual([{
      id: "google/gemma-4-26b-a4b",
      inputModalities: ["text", "image"],
      supportedParameters: ["tools"],
      contextLength: 262144,
    }]);

    expect(capturedUrl).toBe("http://localhost:1234/api/v1/models");
    expect(capturedHeaders.get("authorization")).toBe("Bearer lm-studio-token");
    await expect(fetchLMStudioModelCatalog(
      "openai-compatible",
      "http://localhost:1234/v1",
      "",
    )).resolves.toEqual([{
      id: "google/gemma-4-26b-a4b",
      inputModalities: ["text", "image"],
      supportedParameters: ["tools"],
      contextLength: 262144,
    }]);
    expect(capturedHeaders.has("authorization")).toBe(false);
  });

  it("does not fetch LM Studio metadata from a remote host", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchLMStudioModelCatalog(
      "openai-compatible",
      "https://remote.example.com:1234/v1",
      "local-secret",
    )).resolves.toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("parses Mistral per-model chat, vision, function-calling and reasoning capabilities", () => {
    const nowMs = Date.parse("2026-12-25T00:00:00Z");
    const models = parseMistralModelCatalog({
      data: [
        {
          id: "mistral-large-latest",
          capabilities: {
            completion_chat: true,
            vision: true,
            function_calling: true,
            reasoning: true,
          },
          max_context_length: 262144,
        },
        {
          id: "mistral-small-latest",
          capabilities: {
            completion_chat: true,
            vision: false,
            function_calling: false,
            reasoning: false,
          },
          max_context_length: 131072,
        },
        {
          id: "mistral-embed",
          capabilities: { embedding: true },
          max_context_length: 8192,
        },
        {
          id: "internal-chat-model",
          internal: true,
          capabilities: { completion_chat: true, function_calling: true },
        },
        {
          id: "deprecated-chat-model",
          deprecation: "2026-12-24T00:00:00Z",
          capabilities: { completion_chat: true, function_calling: true },
        },
        {
          id: "scheduled-deprecation-model",
          deprecation: "2026-12-26T00:00:00Z",
          capabilities: { completion_chat: true, vision: true },
        },
        {
          id: "invalid-deprecation-model",
          deprecation: "not-a-date",
          capabilities: { completion_chat: true, function_calling: true },
        },
        {
          id: "archived-chat-model",
          archived: true,
          capabilities: { completion_chat: true, function_calling: true },
        },
      ],
    }, nowMs);

    expect(models).toEqual([
      {
        id: "mistral-large-latest",
        inputModalities: ["text", "image"],
        supportedParameters: ["tools", "reasoning"],
        contextLength: 262144,
      },
      {
        id: "mistral-small-latest",
        contextLength: 131072,
      },
      {
        id: "scheduled-deprecation-model",
        inputModalities: ["text", "image"],
      },
    ]);
  });

  it("reads Mistral capabilities only from the official endpoint and never places the key in the URL", async () => {
    expect(isMistralBaseUrl("openai-compatible", "https://api.mistral.ai/v1")).toBe(true);
    expect(isMistralBaseUrl("openai-compatible", "https://api.mistral.ai")).toBe(true);
    expect(isMistralBaseUrl("anthropic", "https://api.mistral.ai/v1")).toBe(false);
    expect(isMistralBaseUrl("openai-compatible", "http://api.mistral.ai/v1")).toBe(false);
    expect(isMistralBaseUrl("openai-compatible", "https://api.mistral.ai:8443/v1")).toBe(false);
    expect(isMistralBaseUrl("openai-compatible", "https://api.mistral.ai.evil.example/v1")).toBe(false);
    expect(isMistralBaseUrl("openai-compatible", "https://attacker@api.mistral.ai/v1")).toBe(false);
    expect(supportsModelCapabilityCatalog("openai-compatible", "https://api.mistral.ai/v1")).toBe(true);

    let capturedUrl = "";
    let capturedHeaders = new Headers();
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedHeaders = new Headers(init?.headers);
      return Response.json({
        data: [{
          id: "mistral-large-latest",
          capabilities: { completion_chat: true, vision: true, function_calling: true },
          max_context_length: 262144,
        }],
      });
    }));

    await expect(fetchMistralModelCatalog(
      "openai-compatible",
      "https://api.mistral.ai/v1",
      "mistral-private-key",
    )).resolves.toEqual([{
      id: "mistral-large-latest",
      inputModalities: ["text", "image"],
      supportedParameters: ["tools"],
      contextLength: 262144,
    }]);

    expect(capturedUrl).toBe("https://api.mistral.ai/v1/models");
    expect(capturedUrl).not.toContain("mistral-private-key");
    expect(capturedHeaders.get("authorization")).toBe("Bearer mistral-private-key");
  });

  it("does not fetch Mistral capabilities from custom compatible hosts", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchMistralModelCatalog(
      "openai-compatible",
      "https://api.mistral.ai.evil.example/v1",
      "key",
    )).resolves.toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("parses DeepInfra's metadata catalogue without guessing model capabilities", () => {
    expect(parseDeepInfraModelCatalog({
      data: [
        {
          id: "deepseek-ai/DeepSeek-V4.1-Flash",
          metadata: {
            tags: ["chat", "vision", "reasoning"],
            context_length: 1048576,
            pricing: { input_tokens: "0.07", output_tokens: "0.28" },
          },
        },
        {
          id: "meta-llama/Meta-Llama-4-Scout-17B-16E-Instruct",
          metadata: { tags: ["chat"], context_length: 327680 },
        },
        {
          id: "Qwen/Qwen3-Embedding-8B",
          metadata: { tags: ["embed"], context_length: 32768 },
        },
        {
          id: "org/image-generation-model",
          metadata: { tags: ["image", "text-to-image"] },
        },
        {
          id: "org/audio-model",
          metadata: { tags: ["stt", "audio"] },
        },
        {
          id: "org/unknown-model",
          metadata: { tags: ["vision"], context_length: 8192 },
        },
      ],
    })).toEqual([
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
  });

  it("fetches DeepInfra metadata only from its official endpoint and never places the key in the URL", async () => {
    expect(isDeepInfraBaseUrl("openai-compatible", "https://api.deepinfra.com/v1/openai")).toBe(true);
    expect(isDeepInfraBaseUrl("openai-compatible", "https://api.deepinfra.com/v1/openai/")).toBe(true);
    expect(isDeepInfraBaseUrl("openai-compatible", "https://api.deepinfra.com")).toBe(false);
    expect(isDeepInfraBaseUrl("openai-compatible", "http://api.deepinfra.com/v1/openai")).toBe(false);
    expect(isDeepInfraBaseUrl(
      "openai-compatible",
      "https://api.deepinfra.com:" + [8, 4, 4, 3].join("") + "/v1/openai",
    )).toBe(false);
    expect(isDeepInfraBaseUrl("openai-compatible", "https://api.deepinfra.com.evil.example/v1/openai")).toBe(false);
    expect(isDeepInfraBaseUrl("openai-compatible", "https://attacker@api.deepinfra.com/v1/openai")).toBe(false);
    expect(isDeepInfraBaseUrl("openai-compatible", "https://api.deepinfra.com/v1/openai?token=bad")).toBe(false);
    expect(supportsModelCapabilityCatalog("openai-compatible", "https://api.deepinfra.com/v1/openai")).toBe(true);

    let capturedUrl = "";
    let capturedHeaders = new Headers();
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedHeaders = new Headers(init?.headers);
      return Response.json({
        data: [{
          id: "deepseek-ai/DeepSeek-V4.1-Flash",
          metadata: {
            tags: ["chat", "vision", "reasoning"],
            context_length: 1048576,
          },
        }],
      });
    }));

    await expect(fetchDeepInfraModelCatalog(
      "openai-compatible",
      "https://api.deepinfra.com/v1/openai",
      "deepinfra-private-key",
    )).resolves.toEqual([{
      id: "deepseek-ai/DeepSeek-V4.1-Flash",
      inputModalities: ["text", "image"],
      supportedParameters: ["tools", "reasoning"],
      contextLength: 1048576,
    }]);

    expect(capturedUrl).toBe("https://api.deepinfra.com/v1/openai/models?filter=with_meta&sort_by=maf");
    expect(capturedUrl).not.toContain("deepinfra-private-key");
    expect(capturedHeaders.get("authorization")).toBe("Bearer deepinfra-private-key");
  });

  it("does not fetch DeepInfra metadata from custom compatible hosts", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchDeepInfraModelCatalog(
      "openai-compatible",
      "https://deepinfra.example/v1/openai",
      "key",
    )).resolves.toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("preserves API versions embedded before provider-specific path suffixes", () => {
    expect(resolveBaseURL("https://api.deepinfra.com/v1/openai", "openai-compatible"))
      .toBe("https://api.deepinfra.com/v1/openai");
    expect(resolveBaseURL("https://api.example.com/v1/custom", "openai-compatible"))
      .toBe("https://api.example.com/v1/custom");
  });

  it("appends provider version paths only when needed", () => {
    expect(resolveBaseURL("https://api.example.com", "openai")).toBe("https://api.example.com/v1");
    expect(resolveBaseURL("https://api.example.com/v1", "openai")).toBe("https://api.example.com/v1");
    expect(resolveBaseURL("https://api.example.com", "google")).toBe("https://api.example.com/v1beta");
    expect(resolveBaseURL("https://api.example.com", "anthropic")).toBe("https://api.example.com/v1");
  });

  it("provides an automatic fallback model for OpenRouter OAuth connections", () => {
    expect(API_PROVIDER_PRESETS.find((preset) => preset.id === "openrouter")).toMatchObject({
      label: "OpenRouter",
      apiType: "openai-compatible",
      defaultModel: "openrouter/auto",
    });
  });

  it("does not assume a model ID for OpenAI-family providers", () => {
    expect(DEFAULT_OPENAI_MODEL).toBe("");
    expect(defaultModelForApiType("openai")).toBe(DEFAULT_OPENAI_MODEL);
    expect(defaultModelForApiType("openai-compatible")).toBe(DEFAULT_OPENAI_MODEL);
    expect(defaultModelForApiType("anthropic")).toBe("");
    expect(defaultModelForApiType("google")).toBe("");
  });

  it("allows missing API keys only for loopback OpenAI-compatible endpoints", () => {
    expect(isApiKeyOptional("openai-compatible", "http://localhost:1234/v1")).toBe(true);
    expect(isApiKeyOptional("openai-compatible", "http://127.0.0.1:11434/v1")).toBe(true);
    expect(isApiKeyOptional("openai-compatible", "http://[::1]:1234/v1")).toBe(true);
    expect(isApiKeyOptional("openai-compatible", "https://api.example.com/v1")).toBe(false);
    expect(isApiKeyOptional("openai", "http://localhost:1234/v1")).toBe(false);
    expect(isApiKeyOptional("openai-compatible", "file:///tmp/api")).toBe(false);
  });

  it("does not send an empty bearer token to a local model server", async () => {
    let capturedInit: RequestInit | undefined;
    vi.stubGlobal("fetch", vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedInit = init;
      return Response.json({ data: [{ id: "local-model" }] });
    }));
    await expect(fetchModelList("openai-compatible", "http://localhost:1234/v1", "")).resolves.toEqual(["local-model"]);
    expect(new Headers(capturedInit?.headers).has("authorization")).toBe(false);
  });

  it("uses the required Anthropic model-catalog headers", async () => {
    let capturedUrl = "";
    let capturedHeaders = new Headers();
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedHeaders = new Headers(init?.headers);
      return Response.json({ data: [{ id: "claude-sonnet" }] });
    }));
    await expect(fetchModelList("anthropic", "https://api.anthropic.com", "secret")).resolves.toEqual(["claude-sonnet"]);
    expect(capturedUrl).toBe("https://api.anthropic.com/v1/models");
    expect(capturedHeaders.get("x-api-key")).toBe("secret");
    expect(capturedHeaders.get("anthropic-version")).toBe("2023-06-01");
    expect(capturedHeaders.get("anthropic-dangerous-direct-browser-access")).toBe("true");
  });

  it("reads explicit Anthropic model capabilities and leaves unsupported fields unknown", () => {
    const models = parseAnthropicModelCatalog({
      data: [
        {
          id: "claude-opus-5-5",
          lifecycle: "active",
          max_input_tokens: 200000,
          capabilities: {
            image_input: { supported: true },
            pdf_input: { supported: true },
            structured_outputs: { supported: true },
            thinking: { supported: true },
          },
        },
        {
          id: "claude-haiku-5",
          lifecycle: "active",
          max_input_tokens: 100000,
          capabilities: {
            image_input: { supported: false },
            pdf_input: { supported: false },
            structured_outputs: { supported: false },
            thinking: { supported: false },
          },
        },
        {
          id: "retired-claude",
          lifecycle: "retired",
          capabilities: { image_input: { supported: true } },
        },
      ],
    });

    expect(models).toEqual([
      {
        id: "claude-opus-5-5",
        inputModalities: ["image", "file"],
        supportedParameters: ["tools", "structured_outputs", "reasoning"],
        contextLength: 200000,
      },
      {
        id: "claude-haiku-5",
        supportedParameters: ["tools"],
        contextLength: 100000,
      },
    ]);
  });

  it("fetches Anthropic capabilities only from the official endpoint", async () => {
    expect(isAnthropicBaseUrl("anthropic", "https://api.anthropic.com")).toBe(true);
    expect(isAnthropicBaseUrl("anthropic", "https://api.anthropic.com/v1/")).toBe(true);
    expect(isAnthropicBaseUrl("openai-compatible", "https://api.anthropic.com")).toBe(false);
    expect(isAnthropicBaseUrl("anthropic", "https://api.anthropic.com.evil.example")).toBe(false);
    expect(isAnthropicBaseUrl("anthropic", "http://api.anthropic.com")).toBe(false);
    expect(isAnthropicBaseUrl("anthropic", "https://anthropic.example.com")).toBe(false);
    expect(isAnthropicBaseUrl("anthropic", "https://api.anthropic.com:8443")).toBe(false);
    expect(isAnthropicBaseUrl("anthropic", "https://api.anthropic.com?token=not-allowed")).toBe(false);
    expect(isAnthropicBaseUrl("anthropic", "https://" + rejectedUserInfo + "api.anthropic.com")).toBe(false);
    expect(isAnthropicBaseUrl("anthropic", "https://api.anthropic.com#fragment")).toBe(false);
    expect(supportsModelCapabilityCatalog("anthropic", "https://api.anthropic.com")).toBe(true);
    expect(supportsModelCapabilityCatalog("anthropic", "https://anthropic.example.com")).toBe(false);

    let capturedUrl = "";
    let capturedHeaders = new Headers();
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedHeaders = new Headers(init?.headers);
      return Response.json({
        data: [{
          id: "claude-opus-5-5",
          lifecycle: "active",
          max_input_tokens: 200000,
          capabilities: {
            image_input: { supported: true },
            pdf_input: { supported: true },
          },
        }],
      });
    }));

    await expect(fetchAnthropicModelCatalog(
      "anthropic",
      "https://api.anthropic.com",
      "anthropic-private-key",
    )).resolves.toEqual([{
      id: "claude-opus-5-5",
      inputModalities: ["image", "file"],
      supportedParameters: ["tools"],
      contextLength: 200000,
    }]);

    expect(capturedUrl).toBe("https://api.anthropic.com/v1/models?limit=200");
    expect(capturedHeaders.get("x-api-key")).toBe("anthropic-private-key");
    expect(capturedHeaders.get("anthropic-version")).toBe("2026-10-21");
    expect(capturedHeaders.get("anthropic-dangerous-direct-browser-access")).toBe("true");
  });

  it("does not call non-Anthropic hosts through the capability adapter", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchAnthropicModelCatalog(
      "anthropic",
      "https://api.anthropic.com.evil.example",
      "key",
    )).resolves.toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("bounds and deduplicates OpenAI-compatible model ids", async () => {
    const data = Array.from({ length: MODEL_LIST_LIMITS.maxModels + 20 }, (_, i) => ({ id: `model-${i}` }));
    data.push({ id: "model-1" });
    data.push({ id: "x".repeat(MODEL_LIST_LIMITS.maxModelIdChars + 1) });
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ data })));
    const models = await fetchModelList("openai-compatible", "https://api.example.com", "key");
    expect(models).toHaveLength(MODEL_LIST_LIMITS.maxModels);
    expect(new Set(models).size).toBe(models.length);
    expect(models).not.toContain("x".repeat(MODEL_LIST_LIMITS.maxModelIdChars + 1));
  });

  it("normalizes Google model names and keeps the API key out of the URL", async () => {
    let capturedUrl = "";
    let capturedHeaders = new Headers();
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedHeaders = new Headers(init?.headers);
      return Response.json({
        models: [{ name: "models/gemini-pro" }, { name: "gemini-flash" }],
      });
    }));
    await expect(fetchModelList("google", "https://generativelanguage.googleapis.com", "private-key"))
      .resolves.toEqual(["gemini-flash", "gemini-pro"]);
    expect(capturedUrl).toBe("https://generativelanguage.googleapis.com/v1beta/models");
    expect(capturedUrl).not.toContain("private-key");
    expect(capturedHeaders.get("x-goog-api-key")).toBe("private-key");
  });

  it("returns an empty list for valid JSON with an unexpected response shape", async () => {
    for (const payload of [null, [], "unexpected", { data: null }, { data: "not-an-array" }]) {
      vi.stubGlobal("fetch", vi.fn(async () => Response.json(payload)));
      await expect(fetchModelList("openai", "https://api.example.com", "key")).resolves.toEqual([]);
    }
  });

  it("aborts a pending model catalog request when its caller cancels", async () => {
    const controller = new AbortController();
    vi.stubGlobal("fetch", vi.fn((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          "abort",
          () => reject(new DOMException("Aborted", "AbortError")),
          { once: true },
        );
      }),
    ));

    const request = fetchModelList(
      "openai-compatible",
      "https://api.example.com",
      "key",
      controller.signal,
    );
    const rejection = expect(request).rejects.toThrow(/abort/i);
    controller.abort();
    await rejection;
  });

  it("aborts response-body consumption when its caller cancels", async () => {
    const controller = new AbortController();
    let streamController: ReadableStreamDefaultController<Uint8Array> | undefined;
    vi.stubGlobal("fetch", vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = new ReadableStream<Uint8Array>({
        start(stream) {
          streamController = stream;
          init?.signal?.addEventListener(
            "abort",
            () => stream.error(new DOMException("Aborted", "AbortError")),
            { once: true },
          );
        },
      });
      return new Response(body);
    }));

    const request = fetchModelList(
      "openai-compatible",
      "https://api.example.com",
      "key",
      controller.signal,
    );
    const rejection = expect(request).rejects.toThrow(/abort/i);
    await vi.waitFor(() => expect(streamController).toBeDefined());
    controller.abort();
    await rejection;
  });

  it("keeps the request timeout active while the response body is streaming", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const signal = init?.signal;
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        body: null,
        text: () => new Promise<string>((_resolve, reject) => {
          signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
        }),
      } as Response;
    }));
    const request = fetchModelList("openai-compatible", "https://api.example.com", "key");
    const rejection = expect(request).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(MODEL_LIST_LIMITS.timeoutMs);
    await rejection;
  });

  it("times out when the provider never sends response headers", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
      }),
    ));
    const request = fetchModelList("openai-compatible", "https://api.example.com", "key");
    const rejection = expect(request).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(MODEL_LIST_LIMITS.timeoutMs);
    await rejection;
  });

  it("rejects oversized model list responses by content length", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", {
      headers: { "content-length": String(MODEL_LIST_LIMITS.maxResponseBytes + 1) },
    })));
    await expect(fetchModelList("openai", "https://api.example.com", "key")).rejects.toThrow(/too large/i);
  });

  it("rejects oversized streamed model list responses", async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(MODEL_LIST_LIMITS.maxResponseBytes + 1));
        controller.close();
      },
    });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(body)));
    await expect(fetchModelList("openai", "https://api.example.com", "key")).rejects.toThrow(/too large/i);
  });

  it("rejects non-success provider responses with their HTTP status", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 401 })));
    await expect(fetchModelList("openai", "https://api.example.com", "key")).rejects.toThrow("HTTP 401");
  });

  it("reports whether the task model came from automatic routing or saved settings", () => {
    const catalogue = ["claude-haiku", "claude-sonnet-4-5"];
    expect(selectModelForTask({
      configuredModel: "saved-model",
      selectionMode: "automatic",
      models: catalogue,
      apiType: "openai-compatible",
      task: "general",
    })).toEqual({ model: "claude-sonnet-4-5", method: "automatic" });

    expect(selectModelForTask({
      configuredModel: "saved-model",
      selectionMode: "automatic",
      models: [],
      apiType: "openai-compatible",
      task: "general",
    })).toEqual({ model: "saved-model", method: "fallback" });

    expect(selectModelForTask({
      configuredModel: "saved-model",
      selectionMode: "manual",
      models: catalogue,
      apiType: "openai-compatible",
      task: "coding",
    })).toEqual({ model: "saved-model", method: "manual" });

    expect(selectModelForTask({
      configuredModel: "",
      selectionMode: "automatic",
      models: ["text-embedding-3-large"],
      apiType: "openai-compatible",
      task: "general",
    })).toEqual({ model: "", method: "fallback" });
  });

});
