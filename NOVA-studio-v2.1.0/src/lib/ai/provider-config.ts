export type ApiType = "openai-compatible" | "openai" | "anthropic" | "google";

export type ApiAuthMode = "apiKey" | "kiloOAuth";

// Providers expose different model catalogs; never assume one model ID is valid everywhere.
export const DEFAULT_OPENAI_MODEL = "";

/**
 * Common OpenAI-compatible endpoints. Account-specific providers intentionally
 * use editable URL templates; users can always choose "Custom" and enter any
 * compatible endpoint of their own.
 */
export interface ApiProviderPreset {
  id: string;
  label: string;
  baseUrl: string;
  apiType: ApiType;
  category: "cloud" | "local";
  defaultModel?: string;
  /** Official provider page where the user can create an API key. */
  apiKeyUrl?: string;
  /** Official download/setup page for local provider applications. */
  setupUrl?: string;
  /** Official catalogue where local models can be discovered. */
  modelLibraryUrl?: string;
  /** A concise provider-specific setup note displayed below the preset. */
  hint?: string;
}

/** Provider catalogue shown to people; endpoint details stay in advanced settings. */
export const API_PROVIDER_PRESETS: readonly ApiProviderPreset[] = [
  { id: "openai", label: "OpenAI", baseUrl: "https://api.openai.com", apiType: "openai", category: "cloud", apiKeyUrl: "https://platform.openai.com/api-keys" },
  { id: "anthropic", label: "Claude", baseUrl: "https://api.anthropic.com", apiType: "anthropic", category: "cloud", apiKeyUrl: "https://platform.claude.com/settings/keys" },
  { id: "google", label: "Gemini", baseUrl: "https://generativelanguage.googleapis.com", apiType: "google", category: "cloud", apiKeyUrl: "https://aistudio.google.com/apikey" },
  { id: "deepseek", label: "DeepSeek", baseUrl: "https://api.deepseek.com", apiType: "openai-compatible", category: "cloud", apiKeyUrl: "https://platform.deepseek.com/api_keys" },
  { id: "openrouter", label: "OpenRouter", baseUrl: "https://openrouter.ai/api", apiType: "openai-compatible", category: "cloud", apiKeyUrl: "https://openrouter.ai/settings/keys", defaultModel: "openrouter/auto" },
  { id: "groq", label: "Groq", baseUrl: "https://api.groq.com/openai/v1", apiType: "openai-compatible", category: "cloud", apiKeyUrl: "https://console.groq.com/keys" },
  { id: "mistral", label: "Mistral", baseUrl: "https://api.mistral.ai/v1", apiType: "openai-compatible", category: "cloud", apiKeyUrl: "https://console.mistral.ai/api-keys" },
  { id: "xai", label: "xAI", baseUrl: "https://api.x.ai/v1", apiType: "openai-compatible", category: "cloud", apiKeyUrl: "https://console.x.ai" },
  {
    id: "qwen-model-studio",
    label: "Qwen",
    baseUrl: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
    apiType: "openai-compatible",
    category: "cloud",
    defaultModel: "qwen-plus",
  },
  { id: "sambanova", label: "SambaNova", baseUrl: "https://api.sambanova.ai/v1", apiType: "openai-compatible", category: "cloud" },
  { id: "zai", label: "Z.ai", baseUrl: "https://api.z.ai/api/paas/v4", apiType: "openai-compatible", category: "cloud" },
  { id: "kilo", label: "Kilo", baseUrl: "https://ai-gateway.kilo.ai/api/v1", apiType: "openai-compatible", category: "cloud", apiKeyUrl: "https://app.kilo.ai/profile", hint: "Создай Personal Access Token со scope kilo-gateway:inference и сроком действия. PAT рекомендован вместо legacy API key; OAuth-вход также доступен в настольной NOVA." },
  { id: "zro-moonmath", label: "ZRO MoonMath", baseUrl: "https://zro.moonmath.ai/v1", apiType: "openai-compatible", category: "cloud" },
  { id: "huggingface", label: "Hugging Face Inference", baseUrl: "https://router.huggingface.co/v1", apiType: "openai-compatible", category: "cloud", apiKeyUrl: "https://huggingface.co/settings/tokens" },
  { id: "together", label: "Together AI", baseUrl: "https://api.together.ai/v1", apiType: "openai-compatible", category: "cloud", apiKeyUrl: "https://api.together.ai/settings/projects/~current/api-keys", hint: "Для создания API-ключа организации требуется первая покупка кредитов; для запросов нужен положительный баланс." },
  { id: "fireworks", label: "Fireworks AI", baseUrl: "https://api.fireworks.ai/inference/v1", apiType: "openai-compatible", category: "cloud", apiKeyUrl: "https://app.fireworks.ai/api-keys", hint: "OpenAI-совместимый endpoint для serverless inference; доступность моделей и тарификация зависят от аккаунта." },
  { id: "deepinfra", label: "DeepInfra", baseUrl: "https://api.deepinfra.com/v1/openai", apiType: "openai-compatible", category: "cloud", apiKeyUrl: "https://deepinfra.com/dash/keys", hint: "OpenAI-совместимый API. NOVA получает актуальный каталог моделей; оплата зависит от выбранной модели и использования." },
  { id: "nvidia-nim", label: "NVIDIA NIM", baseUrl: "https://integrate.api.nvidia.com/v1", apiType: "openai-compatible", category: "cloud", apiKeyUrl: "https://build.nvidia.com/explore/discover?api-key=true" },
  { id: "arena", label: "Arena API", baseUrl: "https://api.arena.ai/v1", apiType: "openai-compatible", category: "cloud", apiKeyUrl: "https://platform.arena.ai/dashboard/keys", defaultModel: "arena-auto", hint: "Arena Auto выбирает модель внутри Arena. Прямые модели и запросы тарифицируются по балансу рабочего пространства." },
  { id: "cerebras", label: "Cerebras", baseUrl: "https://api.cerebras.ai/v1", apiType: "openai-compatible", category: "cloud", apiKeyUrl: "https://cloud.cerebras.ai/platform", hint: "NOVA проверит доступные модели и фактический ответ. Пробные лимиты зависят от аккаунта." },
  { id: "chutes", label: "Chutes", baseUrl: "https://llm.chutes.ai/v1", apiType: "openai-compatible", category: "cloud", apiKeyUrl: "https://chutes.ai/account/access/", hint: "Для ключа нужен scope на вызов моделей; облачный инференс требует доступных кредитов." },
  { id: "cohere", label: "Cohere", baseUrl: "https://api.cohere.ai/compatibility/v1", apiType: "openai-compatible", category: "cloud", apiKeyUrl: "https://dashboard.cohere.com/api-keys", hint: "Используется OpenAI-совместимый endpoint Cohere; каталог моделей запрашивается через официальный /v1/models." },
  { id: "cloudflare-workers-ai", label: "Cloudflare Workers AI", baseUrl: "https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1", apiType: "openai-compatible", category: "cloud", apiKeyUrl: "https://dash.cloudflare.com/profile/api-tokens", hint: "Кроме API-токена нужен 32-значный Account ID. Для списка моделей нужен Workers AI Read или Metadata Read; для генерации — Workers AI Write." },
  { id: "opencode-console", label: "OpenCode Console", baseUrl: "https://opencode.ai/inference/openai/v1", apiType: "openai-compatible", category: "cloud", apiKeyUrl: "https://opencode.ai/console", hint: "В NOVA доступны модели, разрешённые внешнему API-ключу. Бесплатные модели OpenCode могут быть доступны только внутри самого OpenCode." },
  { id: "ollama", label: "Ollama", baseUrl: "http://localhost:11434", apiType: "openai-compatible", category: "local", setupUrl: "https://ollama.com/download", modelLibraryUrl: "https://ollama.com/library" },
  { id: "lm-studio", label: "LM Studio", baseUrl: "http://localhost:1234/v1", apiType: "openai-compatible", category: "local", setupUrl: "https://lmstudio.ai/download", modelLibraryUrl: "https://lmstudio.ai/models" },
];

export const CLOUDFLARE_WORKERS_AI_BASE_URL_TEMPLATE =
  "https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1";

export function buildCloudflareWorkersAIBaseUrl(accountId: string): string {
  const normalized = accountId.trim();
  if (!/^[a-f0-9]{32}$/i.test(normalized)) {
    return CLOUDFLARE_WORKERS_AI_BASE_URL_TEMPLATE;
  }
  return `https://api.cloudflare.com/client/v4/accounts/${normalized}/ai/v1`;
}

export function getCloudflareWorkersAIAccountId(apiBaseUrl: string): string | null {
  try {
    const url = new URL(apiBaseUrl);
    const match = /^\/client\/v4\/accounts\/([a-f0-9]{32})\/ai\/v1\/?$/i.exec(decodeURIComponent(url.pathname));
    if (
      url.protocol !== "https:" ||
      url.hostname.toLowerCase() !== "api.cloudflare.com" ||
      url.port ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !match
    ) {
      return null;
    }
    return match[1];
  } catch {
    return null;
  }
}

export function isCloudflareWorkersAIBaseUrl(apiBaseUrl: string): boolean {
  try {
    const url = new URL(apiBaseUrl);
    return url.protocol === "https:" &&
      url.hostname.toLowerCase() === "api.cloudflare.com" &&
      !url.port &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      /^\/client\/v4\/accounts\/(?:\{account_id\}|[a-f0-9]{32})\/ai\/v1\/?$/i.test(decodeURIComponent(url.pathname));
  } catch {
    return false;
  }
}

/**
 * Local OpenAI-compatible servers commonly run without authentication.
 * Only loopback addresses are exempt; remote endpoints still require a key.
 */
export function isApiKeyOptional(apiType: ApiType, apiBaseUrl: string): boolean {
  if (apiType !== "openai-compatible") return false;
  try {
    const url = new URL(apiBaseUrl);
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      (url.hostname === "localhost" ||
        url.hostname === "127.0.0.1" ||
        url.hostname === "[::1]" ||
        url.hostname === "::1")
    );
  } catch {
    return false;
  }
}

/**
 * Alibaba Cloud Model Studio exposes model catalogs in its console, but its
 * OpenAI-compatible inference endpoint does not provide the standard GET
 * /models route. Keep the model field manual instead of showing a false
 * connection error; chat completions remain fully supported.
 */
export function supportsModelCatalog(apiType: ApiType, apiBaseUrl: string): boolean {
  if (apiType !== "openai-compatible") return true;
  try {
    const hostname = new URL(apiBaseUrl).hostname.toLowerCase();
    if (hostname === "api.cloudflare.com" && isCloudflareWorkersAIBaseUrl(apiBaseUrl)) {
      return Boolean(getCloudflareWorkersAIAccountId(apiBaseUrl));
    }
    return !(
      hostname === "dashscope.aliyuncs.com" ||
      hostname === "dashscope-intl.aliyuncs.com" ||
      hostname.endsWith(".maas.aliyuncs.com")
    );
  } catch {
    return true;
  }
}

export function defaultModelForApiType(apiType: ApiType): string {
  return apiType === "openai" || apiType === "openai-compatible"
    ? DEFAULT_OPENAI_MODEL
    : "";
}

/** Default API base URLs without version suffixes. */
export const DEFAULT_BASE_URLS: Record<ApiType, string> = {
  "openai-compatible": "http://localhost:11434",
  openai: "https://api.openai.com",
  anthropic: "https://api.anthropic.com",
  google: "https://generativelanguage.googleapis.com",
};

const DEFAULT_VERSION_PATHS: Record<ApiType, string> = {
  "openai-compatible": "/v1",
  openai: "/v1",
  anthropic: "/v1",
  google: "/v1beta",
};

export interface OpenRouterBudgetSnapshot {
  scope?: string;
  limitUsd?: number;
  spendUsd?: number;
  remainingUsd?: number;
  resetInterval?: string | null;
  resetsAt?: string | null;
}

export interface OpenRouterKeyLimits {
  label?: string;
  /** null means the key has no per-key spending cap. */
  limit?: number | null;
  limitReset?: string | null;
  limitRemaining?: number | null;
  usage?: number;
  usageDaily?: number;
  usageWeekly?: number;
  usageMonthly?: number;
  effectiveBudget?: OpenRouterBudgetSnapshot | null;
  freeModelDailyRequests?: {
    used?: number;
    limit?: number;
    remaining?: number;
  };
}

export interface ApiModelMetadata {
  id: string;
  inputModalities?: readonly string[];
  outputModalities?: readonly string[];
  supportedParameters?: readonly string[];
  contextLength?: number;
  pricing?: {
    prompt?: string;
    completion?: string;
    request?: string;
  };
}

export type ModelTask = "general" | "coding" | "reasoning" | "fast";

export function inferModelTaskFromPrompt(prompt: string): ModelTask {
  const text = prompt.trim().toLowerCase();
  if (!text) return "general";

  // Look for an actual edit/build request, not just a mention of code.
  const codingTask =
    /(?:\b(?:build|create|implement|write|rewrite|refactor|fix|debug|add|remove|move|edit|change|update|redesign|develop)\b.{0,80}\b(?:code|website|web app|application|component|interface|page|button|function|file|design|css|html|react|typescript|bug|error)\b|\bwrite code\b|\bcode up\b)/i.test(text) ||
    /(?:создай|сделай|разработай|сверстай|реализуй|напиши|перепиши|переделай|исправь|добавь|удали|перенеси|передвинь|измени|обнови).{0,80}(?:код|сайт|приложени|компонент|интерфейс|страниц|кнопк|функци|файл|дизайн|верстк|ошибк|баг)/i.test(text) ||
    /(?:поменяй|замени|перекрась|перемести|подвинь|сдвинь|увеличь|уменьши|выравняй|растяни|переставь).{0,80}(?:цвет|фон|шрифт|отступ|размер|блок|секци|элемент|панел|кнопк|макет|дизайн|текст|располож|ширин|высот|поле)/i.test(text) ||
    /\b(?:change|make|move|resize|align|adjust|increase|decrease|replace|recolor|restyle)\b.{0,80}\b(?:color|background|font|spacing|padding|margin|size|block|section|element|panel|button|layout|text|width|height|card|navigation)\b/i.test(text);
  if (codingTask) return "coding";

  const reasoningTask =
    /(?:\banaly[sz]e\b|\breason\b|\bexplain\b|\bcompare\b|\bevaluate\b|\barchitecture\b|\btrade-?off\b|\bstrategy\b|\bresearch\b|\bplan\b)/i.test(text) ||
    /(?:проанализируй|объясни|почему|сравни|оцени|архитектур|компромисс|стратеги|исследуй|разбери|продумай|спланируй|аргументируй)/i.test(text);
  if (reasoningTask) return "reasoning";

  const fastTask =
    /(?:\btranslate\b|\btranslation\b|\bsummar(?:y|ize|ise)\b|\bshort(?:ly)?\b|\bquick(?:ly)?\b|\bone sentence\b|\bbriefly\b)/i.test(text) ||
    /(?:переведи|перевод|кратко|коротко|в двух словах|одним предложением|сократи|резюмируй|сводка)/i.test(text);
  if (fastTask) return "fast";

  return "general";
}

const NON_CHAT_MODEL_RE = /(?:embed|embedding|rerank|moderation|whisper|transcri|tts|text-to-speech|image-gen|realtime|audio)/i;

const LIGHTWEIGHT_MODEL_RE =
  /(?:^|[/._-])(?:flash|haiku|mini|nano|lite|small|turbo|instant|fast|\d{1,2}b)(?:$|[/._-])/i;
const REASONING_SPECIALIST_RE =
  /(?:^|[/._-])(?:o1|o3|o4|r1|qwq|reasoner|reasoning|thinking)(?:$|[/._-])|deepseek-r1|qwen-qwq/i;
const OPUS_MODEL_RE = /(?:^|[/._-])opus(?:$|[/._-])/i;
const CODING_MODEL_RE =
  /(?:coder|codestral|devstral|codegemma|starcoder|codeqwen|code-?stral)/i;
const FLAGSHIP_MODEL_RE =
  /claude-(?:opus|sonnet)|(?:^|[/._-])(?:opus|sonnet|pro|plus|large|ultra|max)(?:$|[/._-])|(?:^|[/._-])gpt-[45](?:[.-]|$)|gemini-(?:2\.5|3)(?:-(?:pro|ultra)|$)|deepseek-v[23]|(?:^|[/._-])(?:70b|72b|405b)(?:$|[/._-])|grok-[34](?:[.-]|$)|mistral-large/i;

function modelPreferenceScore(model: string, apiType: ApiType, task: ModelTask): number {
  const id = model.toLowerCase();
  if (NON_CHAT_MODEL_RE.test(id)) return -10_000;

  const isReasoningSpecialist = REASONING_SPECIALIST_RE.test(id);
  const isReasoning = isReasoningSpecialist || OPUS_MODEL_RE.test(id);
  const isLightweight = LIGHTWEIGHT_MODEL_RE.test(id);
  const isCoding = CODING_MODEL_RE.test(id);
  const isFlagship = FLAGSHIP_MODEL_RE.test(id);
  let score = 0;

  // Prefer capable general-purpose models, regardless of provider-specific ID prefixes.
  if (isFlagship) score += task === "fast" ? isLightweight ? 0 : -18 : 38;
  if (isReasoning) {
    score += task === "reasoning"
      ? isReasoningSpecialist ? 92 : 48
      : task === "fast" ? -24 : 16;
  }
  if (isLightweight) score += task === "fast" ? 58 : -16;
  if (isCoding) score += task === "coding" ? 62 : task === "general" ? 8 : -8;

  // Provider-specific refinements, not hard dependencies: OpenRouter and other
  // compatible gateways still receive the same family-based ranking above.
  if (apiType === "anthropic") {
    if (/(?:^|[/._-])opus(?:$|[/._-])/.test(id)) score += 32;
    else if (/claude-sonnet/.test(id)) score += 24;
    else if (/claude-haiku/.test(id)) score += task === "fast" ? 35 : -8;
  }
  if (apiType === "google") {
    if (/gemini.*(?:^|[/._-])pro(?:$|[/._-])/.test(id)) score += task === "fast" ? -8 : 24;
    if (/gemini.*(?:^|[/._-])flash(?:$|[/._-])/.test(id)) score += task === "fast" ? 42 : -8;
  }

  const datedVersion = id.match(/(?:^|[-.])(\d{1,4})[.-](\d{1,3})(?:[.-](\d{1,3}))?/);
  if (datedVersion) {
    score += Number(datedVersion[1]) * 0.1 + Number(datedVersion[2]) * 0.01;
    if (datedVersion[3]) score += Number(datedVersion[3]) * 0.001;
  }
  if (/(?:preview|experimental|latest)/.test(id)) score -= 3;
  return score;
}

/** Exposes the same capability ranking to the cross-provider task router. */
export function scoreModelForTask(
  model: string,
  apiType: ApiType,
  task: ModelTask = "coding",
): number {
  return modelPreferenceScore(model, apiType, task);
}

/** Selects a chat model from the provider's real catalogue. */
export function recommendModel(
  models: readonly string[],
  apiType: ApiType,
  task: ModelTask = "coding",
): string | null {
  const chatModels = models.filter((model) => !NON_CHAT_MODEL_RE.test(model));
  if (chatModels.length === 0) return null;
  return [...chatModels].sort((a, b) => {
    const scoreDifference =
      modelPreferenceScore(b, apiType, task) - modelPreferenceScore(a, apiType, task);
    return scoreDifference || a.localeCompare(b);
  })[0] ?? null;
}

export type ModelSelectionMethod = "automatic" | "fallback" | "manual";

export function selectModelForTask(input: {
  configuredModel: string;
  selectionMode: "automatic" | "manual";
  models: readonly string[];
  apiType: ApiType;
  task: ModelTask;
}): { model: string; method: ModelSelectionMethod } {
  if (input.selectionMode === "manual") {
    return { model: input.configuredModel, method: "manual" };
  }

  const recommendedModel = recommendModel(input.models, input.apiType, input.task);
  return recommendedModel
    ? { model: recommendedModel, method: "automatic" }
    : { model: input.configuredModel, method: "fallback" };
}

export const MODEL_LIST_LIMITS = {
  timeoutMs: 10_000,
  maxResponseBytes: 2 * 1024 * 1024,
  maxModels: 200,
  maxModelIdChars: 160,
} as const;

export interface ProviderConfig {
  apiType: ApiType;
  apiBaseUrl: string;
  apiKey: string;
  model: string;
  headers?: Record<string, string>;
}

function hasVersionPath(url: string): boolean {
  // Some OpenAI-compatible endpoints embed the API version before a
  // provider-specific suffix, e.g. DeepInfra's /v1/openai.
  return /\/v\d+(?:[a-z0-9_-]+)?(?:\/|$)/i.test(url);
}

function normalizeModelId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const model = value.trim();
  if (!model || model.length > MODEL_LIST_LIMITS.maxModelIdChars) return null;
  if (/[\u0000-\u001f\u007f]/.test(model)) return null;
  return model;
}

function finalizeModelIds(values: unknown[]): string[] {
  const out = new Set<string>();
  for (const value of values) {
    const model = normalizeModelId(value);
    if (!model) continue;
    out.add(model);
    if (out.size >= MODEL_LIST_LIMITS.maxModels) break;
  }
  return Array.from(out).sort();
}

function readModelArray(payload: unknown, key: "data" | "models" | "result"): unknown[] {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return [];
  }
  const value = (payload as Record<string, unknown>)[key];
  return Array.isArray(value) ? value : [];
}

function readModelId(model: unknown, key: "id" | "name"): unknown {
  if (!model || typeof model !== "object" || Array.isArray(model)) return null;
  return (model as Record<string, unknown>)[key];
}

async function fetchJsonWithTimeout(
  url: string,
  init: RequestInit,
  externalSignal?: AbortSignal,
): Promise<unknown> {
  const controller = new AbortController();
  const abortFromCaller = () => controller.abort(externalSignal?.reason);
  if (externalSignal?.aborted) {
    abortFromCaller();
  } else {
    externalSignal?.addEventListener("abort", abortFromCaller, { once: true });
  }
  const timer = globalThis.setTimeout(
    () => controller.abort(),
    MODEL_LIST_LIMITS.timeoutMs,
  );
  try {
    const response = await fetch(url, {
      ...init,
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    // Keep the timeout active while consuming the response body too. Fetch can
    // resolve after headers arrive while a provider stalls the JSON stream.
    return await readJsonWithLimit(response);
  } finally {
    globalThis.clearTimeout(timer);
    externalSignal?.removeEventListener("abort", abortFromCaller);
  }
}

async function readJsonWithLimit(response: Response): Promise<unknown> {
  const contentLength = response.headers.get("content-length");
  if (contentLength) {
    const declared = Number(contentLength);
    if (
      Number.isFinite(declared) &&
      declared > MODEL_LIST_LIMITS.maxResponseBytes
    ) {
      throw new Error("Model list response is too large.");
    }
  }

  const reader = response.body?.getReader();
  if (!reader) {
    const text = await response.text();
    if (
      new TextEncoder().encode(text).byteLength >
      MODEL_LIST_LIMITS.maxResponseBytes
    ) {
      throw new Error("Model list response is too large.");
    }
    return JSON.parse(text);
  }

  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > MODEL_LIST_LIMITS.maxResponseBytes) {
      await reader.cancel();
      throw new Error("Model list response is too large.");
    }
    chunks.push(value);
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}

export function resolveBaseURL(url: string, apiType: ApiType): string {
  const cleaned = url.replace(/\/+$/, "");
  if (hasVersionPath(cleaned)) return cleaned;
  return cleaned + DEFAULT_VERSION_PATHS[apiType];
}

/** True only for the official OpenRouter API hosts and API path. */
export function isOpenRouterBaseUrl(apiType: ApiType, apiBaseUrl: string): boolean {
  if (apiType !== "openai-compatible") return false;
  try {
    const url = new URL(resolveBaseURL(apiBaseUrl, apiType));
    const pathname = url.pathname.endsWith("/") ? url.pathname.slice(0, -1) : url.pathname;
    return (
      url.protocol === "https:" &&
      ["openrouter.ai", "eu.openrouter.ai", "us.openrouter.ai"].includes(url.hostname.toLowerCase()) &&
      !url.port &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      pathname === "/api/v1"
    );
  } catch {
    return false;
  }
}

/** True only for Anthropic's official public model catalogue endpoint. */
export function isAnthropicBaseUrl(apiType: ApiType, apiBaseUrl: string): boolean {
  if (apiType !== "anthropic") return false;
  try {
    const url = new URL(resolveBaseURL(apiBaseUrl, apiType));
    const pathname = url.pathname.endsWith("/") ? url.pathname.slice(0, -1) : url.pathname;
    return url.protocol === "https:" &&
      url.hostname.toLowerCase() === "api.anthropic.com" &&
      !url.port &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      pathname === "/v1";
  } catch {
    return false;
  }
}

/** Providers with an official, per-model capability catalogue we can trust. */
export function supportsModelCapabilityCatalog(apiType: ApiType, apiBaseUrl: string): boolean {
  return isOpenRouterBaseUrl(apiType, apiBaseUrl) ||
    isAnthropicBaseUrl(apiType, apiBaseUrl) ||
    isMistralBaseUrl(apiType, apiBaseUrl) ||
    isDeepInfraBaseUrl(apiType, apiBaseUrl) ||
    (apiType === "openai-compatible" && (
      Boolean(getCloudflareWorkersAIAccountId(apiBaseUrl)) ||
      isOllamaEndpoint(apiBaseUrl) ||
      isLMStudioEndpoint(apiBaseUrl)
    ));
}

/** True only for DeepInfra's official OpenAI-compatible catalogue endpoint. */
export function isDeepInfraBaseUrl(apiType: ApiType, apiBaseUrl: string): boolean {
  if (apiType !== "openai-compatible") return false;
  try {
    const url = new URL(resolveBaseURL(apiBaseUrl, apiType));
    const pathname = url.pathname.endsWith("/") ? url.pathname.slice(0, -1) : url.pathname;
    return url.protocol === "https:" &&
      url.hostname.toLowerCase() === "api.deepinfra.com" &&
      pathname === "/v1/openai" &&
      !url.port &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash;
  } catch {
    return false;
  }
}

/** Parse the metadata-rich catalogue, retaining only explicitly tagged chat models. */
export function parseDeepInfraModelCatalog(payload: unknown): ApiModelMetadata[] {
  const result: ApiModelMetadata[] = [];
  const seen = new Set<string>();
  for (const item of readModelArray(payload, "data")) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    const metadata =
      record.metadata && typeof record.metadata === "object" && !Array.isArray(record.metadata)
        ? record.metadata as Record<string, unknown>
        : {};
    const tags = Array.isArray(metadata.tags)
      ? new Set(metadata.tags.filter((tag): tag is string => typeof tag === "string")
        .map((tag) => tag.trim().toLowerCase()))
      : new Set<string>();
    if (!tags.has("chat")) continue;

    const id = normalizeModelId(record.id);
    if (!id || seen.has(id)) continue;
    seen.add(id);

    const inputModalities = tags.has("vision") ? ["text", "image"] : undefined;
    const supportedParameters = ["tools"];
    if (tags.has("reasoning")) supportedParameters.push("reasoning");
    const rawContextLength = metadata.context_length;
    const contextLength =
      typeof rawContextLength === "number" &&
      Number.isSafeInteger(rawContextLength) &&
      rawContextLength > 0 &&
      rawContextLength <= 100_000_000
        ? rawContextLength
        : undefined;

    // DeepInfra documents function tools for chat models. The chat tag alone
    // does not imply vision; that modality requires the explicit "vision" tag.
    result.push({
      id,
      ...(inputModalities ? { inputModalities } : {}),
      supportedParameters,
      ...(contextLength !== undefined ? { contextLength } : {}),
    });
    if (result.length >= MODEL_LIST_LIMITS.maxModels) break;
  }
  return result;
}

/** Fetch DeepInfra metadata from the fixed official catalogue endpoint. */
export async function fetchDeepInfraModelCatalog(
  apiType: ApiType,
  apiBaseUrl: string,
  apiKey: string,
  signal?: AbortSignal,
): Promise<ApiModelMetadata[]> {
  if (!isDeepInfraBaseUrl(apiType, apiBaseUrl)) return [];
  const key = apiKey.trim();
  if (!key) throw new Error("DeepInfra requires an API key to read model capabilities.");
  const baseURL = resolveBaseURL(apiBaseUrl, apiType);
  const payload = await fetchJsonWithTimeout(
    `${baseURL}/models?filter=with_meta&sort_by=maf`,
    { headers: { Authorization: `Bearer ${key}` } },
    signal,
  );
  return parseDeepInfraModelCatalog(payload);
}

/** True only for Mistral's official public model catalogue endpoint. */
export function isMistralBaseUrl(apiType: ApiType, apiBaseUrl: string): boolean {
  if (apiType !== "openai-compatible") return false;
  try {
    const url = new URL(resolveBaseURL(apiBaseUrl, apiType));
    const pathname = url.pathname.endsWith("/") ? url.pathname.slice(0, -1) : url.pathname;
    return url.protocol === "https:" &&
      url.hostname.toLowerCase() === "api.mistral.ai" &&
      pathname === "/v1" &&
      !url.port &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash;
  } catch {
    return false;
  }
}

function isOllamaEndpoint(apiBaseUrl: string): boolean {
  try {
    const url = new URL(apiBaseUrl);
    return (
      url.protocol === "http:" &&
      (url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]") &&
      (url.port === "11434" || url.port === "") &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      (url.pathname === "/" || url.pathname === "/v1" || url.pathname === "/v1/")
    );
  } catch {
    return false;
  }
}

function isLMStudioEndpoint(apiBaseUrl: string): boolean {
  try {
    const url = new URL(apiBaseUrl);
    return (
      url.protocol === "http:" &&
      (url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]") &&
      (url.port === "1234" || url.port === "") &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      (url.pathname === "/" || url.pathname === "/v1" || url.pathname === "/v1/")
    );
  } catch {
    return false;
  }
}

function readBoundedStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items = new Set<string>();
  for (const candidate of value) {
    if (typeof candidate !== "string") continue;
    const normalized = candidate.trim().toLowerCase();
    if (!normalized || normalized.length > 64) continue;
    items.add(normalized);
    if (items.size >= 64) break;
  }
  return [...items];
}

function readModalities(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  if (value.length === 0 || value.every((candidate) => typeof candidate === "string")) {
    return readBoundedStringArray(value);
  }
  const items = new Set<string>();
  for (const candidate of value) {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) continue;
    const type = (candidate as Record<string, unknown>).type;
    if (typeof type !== "string") continue;
    const normalized = type.trim().toLowerCase();
    if (normalized && normalized.length <= 32) items.add(normalized);
    if (items.size >= 16) break;
  }
  return [...items];
}

function readParameterNames(value: unknown): string[] | undefined {
  const direct = readBoundedStringArray(value);
  if (direct) return direct;
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  return Object.keys(value).map((key) => key.trim().toLowerCase())
    .filter((key) => key.length > 0 && key.length <= 64).slice(0, 64);
}

function readDecimalString(value: unknown): string | undefined {
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  const serialized = String(value).trim();
  return serialized.length <= 32 && /^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(serialized)
    ? serialized
    : undefined;
}

/** Parse only documented OpenRouter model metadata; missing fields remain unknown. */
export function parseOpenRouterModelCatalog(payload: unknown): ApiModelMetadata[] {
  const result: ApiModelMetadata[] = [];
  const seen = new Set<string>();
  for (const item of readModelArray(payload, "data")) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    const id = normalizeModelId(record.id);
    if (!id || seen.has(id)) continue;
    seen.add(id);

    const architecture =
      record.architecture && typeof record.architecture === "object" && !Array.isArray(record.architecture)
        ? record.architecture as Record<string, unknown>
        : {};
    const inputModalities =
      readModalities(architecture.input_modalities) ?? readModalities(record.input_modalities);
    const outputModalities =
      readModalities(architecture.output_modalities) ?? readModalities(record.output_modalities);
    const supportedParameters = readParameterNames(record.supported_parameters);
    const contextLength =
      typeof record.context_length === "number" &&
      Number.isSafeInteger(record.context_length) &&
      record.context_length > 0 &&
      record.context_length <= 100_000_000
        ? record.context_length
        : undefined;
    const rawPricing =
      record.pricing && typeof record.pricing === "object" && !Array.isArray(record.pricing)
        ? record.pricing as Record<string, unknown>
        : {};
    const prompt = readDecimalString(rawPricing.prompt);
    const completion = readDecimalString(rawPricing.completion);
    const request = readDecimalString(rawPricing.request);
    const pricing = prompt !== undefined || completion !== undefined || request !== undefined
      ? {
          ...(prompt !== undefined ? { prompt } : {}),
          ...(completion !== undefined ? { completion } : {}),
          ...(request !== undefined ? { request } : {}),
        }
      : undefined;

    result.push({
      id,
      ...(inputModalities !== undefined ? { inputModalities } : {}),
      ...(outputModalities !== undefined ? { outputModalities } : {}),
      ...(supportedParameters !== undefined ? { supportedParameters } : {}),
      ...(contextLength !== undefined ? { contextLength } : {}),
      ...(pricing ? { pricing } : {}),
    });
    if (result.length >= MODEL_LIST_LIMITS.maxModels) break;
  }
  return result;
}

function readFiniteNumber(record: Record<string, unknown>, key: string): number | undefined {
  const value = record[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function readBudgetSnapshot(value: unknown): OpenRouterBudgetSnapshot | null | undefined {
  if (value === null) return null;
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  return {
    ...(typeof record.scope === "string" ? { scope: record.scope } : {}),
    ...(readFiniteNumber(record, "limit_usd") !== undefined ? { limitUsd: readFiniteNumber(record, "limit_usd") } : {}),
    ...(readFiniteNumber(record, "spend_usd") !== undefined ? { spendUsd: readFiniteNumber(record, "spend_usd") } : {}),
    ...(readFiniteNumber(record, "remaining_usd") !== undefined ? { remainingUsd: readFiniteNumber(record, "remaining_usd") } : {}),
    ...(typeof record.reset_interval === "string" || record.reset_interval === null
      ? { resetInterval: record.reset_interval as string | null }
      : {}),
    ...(typeof record.resets_at === "string" || record.resets_at === null
      ? { resetsAt: record.resets_at as string | null }
      : {}),
  };
}

/** Parse only documented, key-scoped OpenRouter limit and usage fields. */
export function parseOpenRouterKeyLimits(payload: unknown): OpenRouterKeyLimits {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("OpenRouter returned an invalid key-limits response.");
  }
  const root = payload as Record<string, unknown>;
  const data = root.data;
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("OpenRouter returned an invalid key-limits response.");
  }
  const record = data as Record<string, unknown>;
  const limit = record.limit === null
    ? null
    : readFiniteNumber(record, "limit");
  const limitRemaining = record.limit_remaining === null
    ? null
    : readFiniteNumber(record, "limit_remaining");
  const effectiveBudget = readBudgetSnapshot(record.effective_budget);
  const freeRequests =
    record.free_model_daily_requests &&
    typeof record.free_model_daily_requests === "object" &&
    !Array.isArray(record.free_model_daily_requests)
      ? record.free_model_daily_requests as Record<string, unknown>
      : null;

  return {
    ...(typeof record.label === "string" ? { label: record.label.slice(0, 120) } : {}),
    ...(limit !== undefined || record.limit === null ? { limit } : {}),
    ...(typeof record.limit_reset === "string" || record.limit_reset === null
      ? { limitReset: record.limit_reset as string | null }
      : {}),
    ...(limitRemaining !== undefined || record.limit_remaining === null
      ? { limitRemaining }
      : {}),
    ...(readFiniteNumber(record, "usage") !== undefined ? { usage: readFiniteNumber(record, "usage") } : {}),
    ...(readFiniteNumber(record, "usage_daily") !== undefined ? { usageDaily: readFiniteNumber(record, "usage_daily") } : {}),
    ...(readFiniteNumber(record, "usage_weekly") !== undefined ? { usageWeekly: readFiniteNumber(record, "usage_weekly") } : {}),
    ...(readFiniteNumber(record, "usage_monthly") !== undefined ? { usageMonthly: readFiniteNumber(record, "usage_monthly") } : {}),
    ...(effectiveBudget !== undefined ? { effectiveBudget } : {}),
    ...(freeRequests ? {
      freeModelDailyRequests: {
        ...(readFiniteNumber(freeRequests, "used") !== undefined ? { used: readFiniteNumber(freeRequests, "used") } : {}),
        ...(readFiniteNumber(freeRequests, "limit") !== undefined ? { limit: readFiniteNumber(freeRequests, "limit") } : {}),
        ...(readFiniteNumber(freeRequests, "remaining") !== undefined ? { remaining: readFiniteNumber(freeRequests, "remaining") } : {}),
      },
    } : {}),
  };
}

/** Check the configured key's spending cap without exposing the key to other hosts. */
export async function fetchOpenRouterKeyLimits(
  apiType: ApiType,
  apiBaseUrl: string,
  apiKey: string,
  signal?: AbortSignal,
): Promise<OpenRouterKeyLimits> {
  if (!isOpenRouterBaseUrl(apiType, apiBaseUrl)) {
    throw new Error("Key-limit checks are available only for official OpenRouter endpoints.");
  }
  const key = apiKey.trim();
  if (!key) throw new Error("Enter an OpenRouter API key to check its spending limits.");
  const payload = await fetchJsonWithTimeout(
    "https://openrouter.ai/api/v1/key",
    { headers: { Authorization: "Bearer " + key } },
    signal,
  );
  return parseOpenRouterKeyLimits(payload);
}

export async function fetchOpenRouterModelCatalog(
  apiType: ApiType,
  apiBaseUrl: string,
  apiKey: string,
  signal?: AbortSignal,
): Promise<ApiModelMetadata[]> {
  if (!isOpenRouterBaseUrl(apiType, apiBaseUrl)) return [];
  if (!apiKey.trim()) throw new Error("OpenRouter requires an API key to read the account model catalogue.");
  const baseURL = resolveBaseURL(apiBaseUrl, apiType);
  const payload = await fetchJsonWithTimeout(
    baseURL + "/models/user",
    { headers: { Authorization: "Bearer " + apiKey } },
    signal,
  );
  return parseOpenRouterModelCatalog(payload);
}

function hasAnthropicModelCapability(
  capabilities: Record<string, unknown>,
  name: string,
): boolean {
  const value = capabilities[name];
  return Boolean(
    value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    (value as Record<string, unknown>).supported === true,
  );
}

/** Parse only documented Anthropic model fields; absent capability flags remain unknown. */
export function parseAnthropicModelCatalog(payload: unknown): ApiModelMetadata[] {
  const result: ApiModelMetadata[] = [];
  const seen = new Set<string>();
  for (const item of readModelArray(payload, "data")) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    if (record.lifecycle === "retired") continue;
    const id = normalizeModelId(record.id);
    if (!id || seen.has(id)) continue;
    seen.add(id);

    const capabilities =
      record.capabilities && typeof record.capabilities === "object" && !Array.isArray(record.capabilities)
        ? record.capabilities as Record<string, unknown>
        : {};
    const inputModalities: string[] = [];
    if (hasAnthropicModelCapability(capabilities, "image_input")) inputModalities.push("image");
    // The chat attachment pipeline marks PDF documents as "file".
    if (hasAnthropicModelCapability(capabilities, "pdf_input")) inputModalities.push("file");

    // The Messages API documents client-side tool loops for all Claude models.
    // This is an API-level guarantee, not an inference from model names.
    const supportedParameters = ["tools"];
    if (hasAnthropicModelCapability(capabilities, "structured_outputs")) {
      supportedParameters.push("structured_outputs");
    }
    if (hasAnthropicModelCapability(capabilities, "thinking")) {
      supportedParameters.push("reasoning");
    }

    const maxInputTokens = record.max_input_tokens;
    const contextLength =
      typeof maxInputTokens === "number" &&
      Number.isSafeInteger(maxInputTokens) &&
      maxInputTokens > 0 &&
      maxInputTokens <= 100_000_000
        ? maxInputTokens
        : undefined;

    result.push({
      id,
      ...(inputModalities.length > 0 ? { inputModalities } : {}),
      supportedParameters,
      ...(contextLength !== undefined ? { contextLength } : {}),
    });
    if (result.length >= MODEL_LIST_LIMITS.maxModels) break;
  }
  return result;
}

/** Read the official Anthropic model catalogue and its documented per-model capabilities. */
export async function fetchAnthropicModelCatalog(
  apiType: ApiType,
  apiBaseUrl: string,
  apiKey: string,
  signal?: AbortSignal,
): Promise<ApiModelMetadata[]> {
  if (!isAnthropicBaseUrl(apiType, apiBaseUrl)) return [];
  const key = apiKey.trim();
  if (!key) throw new Error("Anthropic requires an API key to read the model catalogue.");
  const baseURL = resolveBaseURL(apiBaseUrl, apiType);
  const payload = await fetchJsonWithTimeout(
    `${baseURL}/models?limit=${MODEL_LIST_LIMITS.maxModels}`,
    {
      headers: {
        "x-api-key": key,
        "anthropic-version": "2026-10-21",
        "anthropic-dangerous-direct-browser-access": "true",
      },
    },
    signal,
  );
  return parseAnthropicModelCatalog(payload);
}

const OLLAMA_CAPABILITY_DISCOVERY = {
  maxModels: 64,
  concurrency: 4,
} as const;

/** Parse only explicit capabilities returned by Ollama's native /api/show endpoint. */
export function parseOllamaModelCapabilities(
  modelId: string,
  payload: unknown,
): ApiModelMetadata | null {
  const id = normalizeModelId(modelId);
  if (!id || !payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const record = payload as Record<string, unknown>;
  const capabilities = Array.isArray(record.capabilities)
    ? new Set(record.capabilities.filter((value): value is string => typeof value === "string")
      .map((value) => value.trim().toLowerCase()))
    : new Set<string>();

  const inputModalities = capabilities.has("vision") ? ["text", "image"] : undefined;
  const supportedParameters: string[] = [];
  if (capabilities.has("tools")) supportedParameters.push("tools");
  // Current Ollama /api/show exposes thinking controls in a dedicated object.
  // Keep the capability-array flag for older compatible model payloads.
  const thinking =
    record.thinking && typeof record.thinking === "object" && !Array.isArray(record.thinking)
      ? record.thinking as Record<string, unknown>
      : {};
  const thinkingValues = Array.isArray(thinking.values) ? thinking.values : [];
  const hasEnabledThinkingValue = thinkingValues.some((value) =>
    value === true || (typeof value === "string" && value.trim().toLowerCase() !== "off"),
  );
  const hasEnabledThinkingDefault =
    thinking.default === true ||
    (typeof thinking.default === "string" && thinking.default.trim().toLowerCase() !== "off");
  if (capabilities.has("thinking") || hasEnabledThinkingValue || hasEnabledThinkingDefault) {
    supportedParameters.push("reasoning");
  }

  const modelInfo =
    record.model_info && typeof record.model_info === "object" && !Array.isArray(record.model_info)
      ? record.model_info as Record<string, unknown>
      : {};
  const contextEntry = Object.entries(modelInfo).find(([key, value]) =>
    key.toLowerCase().endsWith(".context_length") &&
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value > 0 &&
    value <= 100_000_000,
  );
  const contextLength = contextEntry?.[1] as number | undefined;

  return {
    id,
    ...(inputModalities ? { inputModalities } : {}),
    ...(supportedParameters.length > 0 ? { supportedParameters } : {}),
    ...(contextLength !== undefined ? { contextLength } : {}),
  };
}

/** Discover local Ollama capabilities through its native tags and per-model show endpoints. */
export async function fetchOllamaModelCatalog(
  apiType: ApiType,
  apiBaseUrl: string,
  _apiKey: string,
  signal?: AbortSignal,
): Promise<ApiModelMetadata[]> {
  if (apiType !== "openai-compatible" || !isOllamaEndpoint(apiBaseUrl)) return [];
  const nativeBase = new URL(apiBaseUrl).origin;
  const tags = await fetchJsonWithTimeout(`${nativeBase}/api/tags`, {}, signal);
  const modelIds = finalizeModelIds(
    readModelArray(tags, "models").map((model) => readModelId(model, "name")),
  ).slice(0, OLLAMA_CAPABILITY_DISCOVERY.maxModels);
  if (modelIds.length === 0) return [];

  const results: ApiModelMetadata[] = [];
  let nextIndex = 0;
  const worker = async (): Promise<void> => {
    while (nextIndex < modelIds.length) {
      if (signal?.aborted) throw new DOMException("The operation was aborted.", "AbortError");
      const modelId = modelIds[nextIndex++];
      try {
        const payload = await fetchJsonWithTimeout(
          `${nativeBase}/api/show`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ model: modelId, verbose: true }),
          },
          signal,
        );
        const metadata = parseOllamaModelCapabilities(modelId, payload);
        if (metadata) results.push(metadata);
      } catch (error) {
        if (signal?.aborted) throw error;
        // A single unavailable model must not hide capabilities of other local models.
      }
    }
  };

  const workers = Array.from(
    { length: Math.min(OLLAMA_CAPABILITY_DISCOVERY.concurrency, modelIds.length) },
    () => worker(),
  );
  await Promise.all(workers);
  return results.sort((left, right) => left.id.localeCompare(right.id));
}

/** Parse only documented Mistral model capabilities; non-chat and archived models are excluded. */
export function parseMistralModelCatalog(
  payload: unknown,
  nowMs: number = Date.now(),
): ApiModelMetadata[] {
  const items = Array.isArray(payload) ? payload : readModelArray(payload, "data");
  const result: ApiModelMetadata[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    const deprecation = record.deprecation;
    const deprecationDate =
      typeof deprecation === "string" ? Date.parse(deprecation.trim()) : Number.NaN;
    const hasDeprecation = deprecation !== null && deprecation !== undefined;
    const isDeprecated = hasDeprecation && (
      typeof deprecation !== "string" ||
      !Number.isFinite(deprecationDate) ||
      deprecationDate <= nowMs
    );
    if (record.archived === true || record.internal === true || isDeprecated) continue;
    const capabilities =
      record.capabilities && typeof record.capabilities === "object" && !Array.isArray(record.capabilities)
        ? record.capabilities as Record<string, unknown>
        : {};
    // Model list includes embeddings and other task-specific models. Require an
    // explicit chat capability before considering the entry for conversations.
    if (capabilities.completion_chat !== true) continue;
    const id = normalizeModelId(record.id);
    if (!id || seen.has(id)) continue;
    seen.add(id);

    const inputModalities = capabilities.vision === true ? ["text", "image"] : undefined;
    const supportedParameters: string[] = [];
    if (capabilities.function_calling === true) supportedParameters.push("tools");
    if (capabilities.reasoning === true) supportedParameters.push("reasoning");
    const maxContextLength = record.max_context_length;
    const contextLength =
      typeof maxContextLength === "number" &&
      Number.isSafeInteger(maxContextLength) &&
      maxContextLength > 0 &&
      maxContextLength <= 100_000_000
        ? maxContextLength
        : undefined;

    result.push({
      id,
      ...(inputModalities ? { inputModalities } : {}),
      ...(supportedParameters.length > 0 ? { supportedParameters } : {}),
      ...(contextLength !== undefined ? { contextLength } : {}),
    });
    if (result.length >= MODEL_LIST_LIMITS.maxModels) break;
  }
  return result;
}

/** Fetch Mistral model capabilities from the official Models API. */
export async function fetchMistralModelCatalog(
  apiType: ApiType,
  apiBaseUrl: string,
  apiKey: string,
  signal?: AbortSignal,
): Promise<ApiModelMetadata[]> {
  if (!isMistralBaseUrl(apiType, apiBaseUrl)) return [];
  const key = apiKey.trim();
  if (!key) throw new Error("Mistral requires an API key to read model capabilities.");
  const baseURL = resolveBaseURL(apiBaseUrl, apiType);
  const payload = await fetchJsonWithTimeout(
    `${baseURL}/models`,
    { headers: { Authorization: `Bearer ${key}` } },
    signal,
  );
  return parseMistralModelCatalog(payload);
}

/** Parse the current LM Studio v1 model catalogue, keeping unsupported fields unknown. */
export function parseLMStudioModelCatalog(payload: unknown): ApiModelMetadata[] {
  const result: ApiModelMetadata[] = [];
  const seen = new Set<string>();
  for (const item of readModelArray(payload, "models")) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    if (record.type !== "llm") continue;
    const id = normalizeModelId(record.key ?? record.id);
    if (!id || seen.has(id)) continue;
    seen.add(id);

    const capabilities =
      record.capabilities && typeof record.capabilities === "object" && !Array.isArray(record.capabilities)
        ? record.capabilities as Record<string, unknown>
        : {};
    const inputModalities = capabilities.vision === true ? ["text", "image"] : undefined;
    const supportedParameters: string[] = [];
    if (capabilities.trained_for_tool_use === true) supportedParameters.push("tools");

    const reasoning =
      capabilities.reasoning && typeof capabilities.reasoning === "object" && !Array.isArray(capabilities.reasoning)
        ? capabilities.reasoning as Record<string, unknown>
        : {};
    const reasoningOptions = readBoundedStringArray(reasoning.allowed_options);
    if (
      reasoningOptions?.some((option) => option !== "off") ||
      (typeof reasoning.default === "string" && reasoning.default !== "off")
    ) {
      supportedParameters.push("reasoning");
    }

    const maxContextLength = record.max_context_length;
    const contextLength =
      typeof maxContextLength === "number" &&
      Number.isSafeInteger(maxContextLength) &&
      maxContextLength > 0 &&
      maxContextLength <= 100_000_000
        ? maxContextLength
        : undefined;

    result.push({
      id,
      ...(inputModalities ? { inputModalities } : {}),
      ...(supportedParameters.length > 0 ? { supportedParameters } : {}),
      ...(contextLength !== undefined ? { contextLength } : {}),
    });
    if (result.length >= MODEL_LIST_LIMITS.maxModels) break;
  }
  return result;
}

/** Discover local LM Studio model capabilities through its current native v1 API. */
export async function fetchLMStudioModelCatalog(
  apiType: ApiType,
  apiBaseUrl: string,
  apiKey: string,
  signal?: AbortSignal,
): Promise<ApiModelMetadata[]> {
  if (apiType !== "openai-compatible" || !isLMStudioEndpoint(apiBaseUrl)) return [];
  const nativeBase = new URL(apiBaseUrl).origin;
  const key = apiKey.trim();
  const headers: Record<string, string> = {};
  if (key) headers.Authorization = `Bearer ${key}`;
  const payload = await fetchJsonWithTimeout(
    `${nativeBase}/api/v1/models`,
    { headers },
    signal,
  );
  return parseLMStudioModelCatalog(payload);
}

/** Fetch Workers AI model capabilities using Cloudflare's documented OpenRouter marketplace response format. */
export async function fetchCloudflareWorkersAIModelCatalog(
  apiType: ApiType,
  apiBaseUrl: string,
  apiKey: string,
  signal?: AbortSignal,
): Promise<ApiModelMetadata[]> {
  if (apiType !== "openai-compatible") return [];
  const accountId = getCloudflareWorkersAIAccountId(apiBaseUrl);
  if (!accountId) return [];
  const key = apiKey.trim();
  if (!key) throw new Error("Cloudflare Workers AI requires an API token to read model capabilities.");

  const payload = await fetchJsonWithTimeout(
    `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/models/search?per_page=100&page=1&task=Text%20Generation&hide_experimental=true&format=openrouter`,
    { headers: { Authorization: "Bearer " + key } },
    signal,
  );
  return parseOpenRouterModelCatalog(payload);
}

/** Shared capability-catalog entry point used by automatic provider routing. */
export async function fetchProviderModelCapabilities(
  apiType: ApiType,
  apiBaseUrl: string,
  apiKey: string,
  signal?: AbortSignal,
): Promise<ApiModelMetadata[]> {
  if (isOpenRouterBaseUrl(apiType, apiBaseUrl)) {
    return fetchOpenRouterModelCatalog(apiType, apiBaseUrl, apiKey, signal);
  }
  if (isAnthropicBaseUrl(apiType, apiBaseUrl)) {
    return fetchAnthropicModelCatalog(apiType, apiBaseUrl, apiKey, signal);
  }
  if (isMistralBaseUrl(apiType, apiBaseUrl)) {
    return fetchMistralModelCatalog(apiType, apiBaseUrl, apiKey, signal);
  }
  if (isDeepInfraBaseUrl(apiType, apiBaseUrl)) {
    return fetchDeepInfraModelCatalog(apiType, apiBaseUrl, apiKey, signal);
  }
  if (apiType === "openai-compatible" && getCloudflareWorkersAIAccountId(apiBaseUrl)) {
    return fetchCloudflareWorkersAIModelCatalog(apiType, apiBaseUrl, apiKey, signal);
  }
  if (apiType === "openai-compatible" && isOllamaEndpoint(apiBaseUrl)) {
    return fetchOllamaModelCatalog(apiType, apiBaseUrl, apiKey, signal);
  }
  if (apiType === "openai-compatible" && isLMStudioEndpoint(apiBaseUrl)) {
    return fetchLMStudioModelCatalog(apiType, apiBaseUrl, apiKey, signal);
  }
  return [];
}

export async function fetchModelList(
  apiType: ApiType,
  apiBaseUrl: string,
  apiKey: string,
  signal?: AbortSignal,
): Promise<string[]> {
  const baseURL = resolveBaseURL(apiBaseUrl, apiType);

  if (isOpenRouterBaseUrl(apiType, apiBaseUrl)) {
    return (await fetchOpenRouterModelCatalog(apiType, apiBaseUrl, apiKey, signal)).map((model) => model.id);
  }

  if (apiType === "openai-compatible" && isCloudflareWorkersAIBaseUrl(apiBaseUrl)) {
    const accountId = getCloudflareWorkersAIAccountId(apiBaseUrl);
    if (!accountId) throw new Error("Cloudflare Account ID must be 32 hexadecimal characters.");
    const json = await fetchJsonWithTimeout(
      `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/models/search?per_page=100&page=1&task=Text%20Generation&hide_experimental=true`,
      { headers: { Authorization: `Bearer ${apiKey}` } },
      signal,
    );
    return finalizeModelIds(
      readModelArray(json, "result").map((model) => readModelId(model, "name")),
    );
  }

  if (apiType === "openai-compatible") {
    const url = new URL(baseURL);
    if (
      url.hostname.toLowerCase() === "api.cohere.ai" &&
      /\/compatibility\/v1\/?$/i.test(url.pathname)
    ) {
      const json = await fetchJsonWithTimeout(
        `${url.origin}/v1/models?endpoint=chat&page_size=1000`,
        { headers: { Authorization: `Bearer ${apiKey}` } },
        signal,
      );
      return finalizeModelIds(
        readModelArray(json, "models").map((model) => readModelId(model, "name")),
      );
    }
  }

  switch (apiType) {
    case "openai-compatible":
    case "openai": {
      const headers: Record<string, string> = {};
      if (apiKey.trim() || !isApiKeyOptional(apiType, apiBaseUrl)) {
        headers.Authorization = `Bearer ${apiKey}`;
      }
      try {
        const json = await fetchJsonWithTimeout(`${baseURL}/models`, { headers }, signal);
        const ids = finalizeModelIds(
          readModelArray(json, "data").map((model) => readModelId(model, "id")),
        );
        if (ids.length > 0 || !isOllamaEndpoint(apiBaseUrl)) return ids;
      } catch (error) {
        if (!isOllamaEndpoint(apiBaseUrl)) throw error;
        if (signal?.aborted) throw error;
      }
      const nativeBase = apiBaseUrl.replace(/\/+$/, "").replace(/\/v1$/i, "");
      const nativeJson = await fetchJsonWithTimeout(`${nativeBase}/api/tags`, {}, signal);
      return finalizeModelIds(
        readModelArray(nativeJson, "models").map((model) => readModelId(model, "name")),
      );
    }

    case "anthropic": {
      const json = await fetchJsonWithTimeout(
        `${baseURL}/models`,
        {
          headers: {
            "x-api-key": apiKey,
            "anthropic-version": "2023-06-01",
            "anthropic-dangerous-direct-browser-access": "true",
          },
        },
        signal,
      );
      return finalizeModelIds(
        readModelArray(json, "data").map((model) => readModelId(model, "id")),
      );
    }

    case "google": {
      const json = await fetchJsonWithTimeout(
        `${baseURL}/models`,
        { headers: { "x-goog-api-key": apiKey } },
        signal,
      );
      return finalizeModelIds(
        readModelArray(json, "models").map((model) => {
          const name = readModelId(model, "name");
          return typeof name === "string" ? name.replace(/^models\//, "") : null;
        }),
      );
    }

    default:
      return [];
  }
}


/**
 * Best-effort inference from public provider URL patterns. Unknown providers
 * default to the broadly supported OpenAI-compatible protocol; users can
 * override this in advanced connection settings.
 */
export function detectApiTypeForBaseUrl(value: string): ApiType | null {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const hostname = url.hostname.toLowerCase();
  const pathname = url.pathname.toLowerCase();
  if (hostname === "api.anthropic.com" || pathname.endsWith("/messages")) return "anthropic";
  if (hostname === "generativelanguage.googleapis.com" || pathname.includes("/v1beta")) return "google";
  if (hostname === "api.openai.com" || pathname.endsWith("/responses")) return "openai";
  return "openai-compatible";
}

function readGeneratedText(payload: unknown, apiType: ApiType): string {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return "";
  const record = payload as Record<string, unknown>;
  if (apiType === "openai-compatible") {
    const choices = record.choices;
    if (!Array.isArray(choices) || !choices[0] || typeof choices[0] !== "object") return "";
    const message = (choices[0] as Record<string, unknown>).message;
    if (!message || typeof message !== "object") return "";
    const content = (message as Record<string, unknown>).content;
    if (typeof content === "string") return content;
    if (!Array.isArray(content)) return "";
    return content.flatMap((part) => {
      if (!part || typeof part !== "object") return [];
      const text = (part as Record<string, unknown>).text;
      return typeof text === "string" ? [text] : [];
    }).join("");
  }
  if (apiType === "openai") {
    if (typeof record.output_text === "string") return record.output_text;
    const output = record.output;
    if (!Array.isArray(output)) return "";
    return output.flatMap((item) => {
      if (!item || typeof item !== "object") return [];
      const content = (item as Record<string, unknown>).content;
      if (!Array.isArray(content)) return [];
      return content.flatMap((part) => {
        if (!part || typeof part !== "object") return [];
        const text = (part as Record<string, unknown>).text;
        return typeof text === "string" ? [text] : [];
      });
    }).join("");
  }
  if (apiType === "anthropic") {
    const content = record.content;
    if (!Array.isArray(content)) return "";
    return content.flatMap((part) => {
      if (!part || typeof part !== "object") return [];
      const text = (part as Record<string, unknown>).text;
      return typeof text === "string" ? [text] : [];
    }).join("");
  }
  const candidates = record.candidates;
  if (!Array.isArray(candidates) || !candidates[0] || typeof candidates[0] !== "object") return "";
  const content = (candidates[0] as Record<string, unknown>).content;
  if (!content || typeof content !== "object") return "";
  const parts = (content as Record<string, unknown>).parts;
  if (!Array.isArray(parts)) return "";
  return parts.flatMap((part) => {
    if (!part || typeof part !== "object") return [];
    const text = (part as Record<string, unknown>).text;
    return typeof text === "string" ? [text] : [];
  }).join("");
}

/** Sends a deliberate, tiny non-streaming generation request and returns its text. */
export async function testModelConnection(
  apiType: ApiType,
  apiBaseUrl: string,
  apiKey: string,
  model: string,
  signal?: AbortSignal,
): Promise<string> {
  const selectedModel = model.trim();
  if (!selectedModel) throw new Error("A model must be selected before testing.");
  const baseURL = resolveBaseURL(apiBaseUrl, apiType);
  const prompt = "Ответь одним словом: работает.";
  let payload: unknown;

  switch (apiType) {
    case "openai-compatible":
      payload = await fetchJsonWithTimeout(`${baseURL}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(apiKey.trim() ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify({
          model: selectedModel,
          messages: [{ role: "user", content: prompt }],
          max_tokens: 16,
          stream: false,
        }),
      }, signal);
      break;
    case "openai":
      payload = await fetchJsonWithTimeout(`${baseURL}/responses`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model: selectedModel,
          input: prompt,
          max_output_tokens: 16,
          stream: false,
        }),
      }, signal);
      break;
    case "anthropic":
      payload = await fetchJsonWithTimeout(`${baseURL}/messages`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
          "anthropic-dangerous-direct-browser-access": "true",
        },
        body: JSON.stringify({
          model: selectedModel,
          max_tokens: 16,
          messages: [{ role: "user", content: prompt }],
        }),
      }, signal);
      break;
    case "google": {
      const modelPath = selectedModel.replace(/^models\//, "");
      const url = `${baseURL}/models/${encodeURIComponent(modelPath)}:generateContent`;
      payload = await fetchJsonWithTimeout(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { maxOutputTokens: 16 },
        }),
      }, signal);
      break;
    }
  }

  const text = readGeneratedText(payload, apiType).trim();
  if (!text) throw new Error("The model returned an empty response.");
  return text.slice(0, 240);
}
