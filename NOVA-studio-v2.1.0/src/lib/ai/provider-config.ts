export type ApiType = "openai-compatible" | "openai" | "anthropic" | "google";

// Providers expose different model catalogs; never assume one model ID is valid everywhere.
export const DEFAULT_OPENAI_MODEL = "";

/**
 * Common OpenAI-compatible endpoints. Account-specific providers intentionally
 * use editable URL templates; users can always choose "Custom" and enter any
 * compatible endpoint of their own.
 */
export const API_PROVIDER_PRESETS = [
  { id: "lm-studio", label: "LM Studio", baseUrl: "http://localhost:1234/v1" },
  { id: "ollama", label: "Ollama", baseUrl: "http://localhost:11434/v1" },
  { id: "sambanova", label: "SambaNova Cloud", baseUrl: "https://api.sambanova.ai/v1" },
  { id: "zai", label: "Z.ai", baseUrl: "https://api.z.ai/api/paas/v4" },
  {
    id: "qwen-model-studio",
    label: "Qwen — Alibaba Cloud Model Studio",
    // The legacy international endpoint remains available without a workspace ID.
    // Region-specific workspace endpoints can be entered in the editable URL field.
    baseUrl: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
  },
  { id: "kilo", label: "Kilo AI Gateway", baseUrl: "https://ai-gateway.kilo.ai/api/v1" },
  { id: "zro-moonmath", label: "ZRO MoonMath", baseUrl: "https://zro.moonmath.ai/v1" },
  {
    id: "cloudflare",
    label: "Cloudflare Workers AI",
    baseUrl: "https://api.cloudflare.com/client/v4/accounts/YOUR_ACCOUNT_ID/ai/v1",
  },
] as const;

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
  return /\/v\d+(\w*)$/.test(url);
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

function readModelArray(payload: unknown, key: "data" | "models"): unknown[] {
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

export async function fetchModelList(
  apiType: ApiType,
  apiBaseUrl: string,
  apiKey: string,
  signal?: AbortSignal,
): Promise<string[]> {
  const baseURL = resolveBaseURL(apiBaseUrl, apiType);

  switch (apiType) {
    case "openai-compatible":
    case "openai": {
      const headers: Record<string, string> = {};
      if (apiKey.trim() || !isApiKeyOptional(apiType, apiBaseUrl)) {
        headers.Authorization = `Bearer ${apiKey}`;
      }
      const json = await fetchJsonWithTimeout(`${baseURL}/models`, { headers }, signal);
      return finalizeModelIds(
        readModelArray(json, "data").map((model) => readModelId(model, "id")),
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
      const url = `${baseURL}/models?key=${encodeURIComponent(apiKey)}`;
      const json = await fetchJsonWithTimeout(url, {}, signal);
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
      const url = `${baseURL}/models/${encodeURIComponent(modelPath)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      payload = await fetchJsonWithTimeout(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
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
