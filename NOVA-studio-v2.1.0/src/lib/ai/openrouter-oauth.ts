import { openUrl } from "@tauri-apps/plugin-opener";
import { startTauriOAuthLoopback } from "../mcp/tauri-host";
import { isNativeDesktopHost } from "../secure-storage";
import { fetchModelList } from "./provider-config";

const OPENROUTER_AUTH_URL = "https://openrouter.ai/auth";
const OPENROUTER_KEY_EXCHANGE_URL = "https://openrouter.ai/api/v1/auth/keys";
const OPENROUTER_BASE_URL = "https://openrouter.ai/api";
const OAUTH_TIMEOUT_MS = 5 * 60 * 1000;

type OAuthLoopback = Awaited<ReturnType<typeof startTauriOAuthLoopback>>;

export interface OpenRouterOAuthResult {
  apiKey: string;
  models: string[];
}

export interface OpenRouterOAuthDependencies {
  isNativeDesktop: () => boolean;
  startLoopback: (requestId: string, timeoutMs?: number) => Promise<OAuthLoopback>;
  openExternalUrl: (url: string) => Promise<void>;
  fetch: typeof fetch;
  fetchModels: (apiKey: string) => Promise<string[]>;
}

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/g, "");
}

function createRandomToken(): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
  return encodeBase64Url(bytes);
}

async function createS256Challenge(verifier: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(verifier),
  );
  return encodeBase64Url(new Uint8Array(digest));
}

const defaultDependencies: OpenRouterOAuthDependencies = {
  isNativeDesktop: isNativeDesktopHost,
  startLoopback: startTauriOAuthLoopback,
  openExternalUrl: openUrl,
  fetch: (...args) => globalThis.fetch(...args),
  fetchModels: (apiKey) =>
    fetchModelList("openai-compatible", OPENROUTER_BASE_URL, apiKey),
};

/**
 * Uses OpenRouter's official PKCE flow. The one-time verifier and returned key
 * stay in memory; the caller must persist the key only to the OS keychain.
 */
export async function connectOpenRouterOAuth(
  overrides: Partial<OpenRouterOAuthDependencies> = {},
): Promise<OpenRouterOAuthResult> {
  const dependencies = { ...defaultDependencies, ...overrides };

  if (!dependencies.isNativeDesktop()) {
    throw new Error(
      "Автоматический вход OpenRouter доступен только в настольной NOVA с системным хранилищем ключей.",
    );
  }

  const codeVerifier = createRandomToken();
  const codeChallenge = await createS256Challenge(codeVerifier);
  const state = createRandomToken();
  const requestId = `openrouter-${state.slice(0, 20)}`;
  let loopback: OAuthLoopback | null = null;

  try {
    loopback = await dependencies.startLoopback(requestId, OAUTH_TIMEOUT_MS);

    const authorizationUrl = new URL(OPENROUTER_AUTH_URL);
    authorizationUrl.searchParams.set("callback_url", loopback.redirectUri);
    authorizationUrl.searchParams.set("code_challenge", codeChallenge);
    authorizationUrl.searchParams.set("code_challenge_method", "S256");
    authorizationUrl.searchParams.set("key_label", "NOVA");
    authorizationUrl.searchParams.set("expiration", "90-days");
    authorizationUrl.searchParams.set("state", state);

    await dependencies.openExternalUrl(authorizationUrl.toString());

    const callback = await loopback.callback;
    if (callback.get("state") !== state) {
      throw new Error("Ответ OpenRouter не прошёл проверку безопасности. Запусти подключение ещё раз.");
    }

    const code = callback.get("code");
    if (!code) {
      throw new Error("Вход в OpenRouter был отменён или код авторизации не получен.");
    }

    const response = await dependencies.fetch(OPENROUTER_KEY_EXCHANGE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code,
        code_verifier: codeVerifier,
        code_challenge_method: "S256",
      }),
      cache: "no-store",
    });

    if (!response.ok) {
      throw new Error(`OpenRouter не подтвердил подключение (HTTP ${response.status}).`);
    }

    const payload: unknown = await response.json();
    const apiKey =
      payload && typeof payload === "object" && "key" in payload
        ? (payload as { key?: unknown }).key
        : null;

    if (typeof apiKey !== "string" || !apiKey.startsWith("sk-or-") || apiKey.length < 20) {
      throw new Error("OpenRouter вернул некорректный ключ. Подключение не сохранено.");
    }

    const models = await dependencies.fetchModels(apiKey);
    if (!Array.isArray(models) || models.length === 0) {
      throw new Error("Вход выполнен, но каталог моделей OpenRouter пока недоступен. Ключ не сохранён.");
    }

    return { apiKey, models };
  } catch (error) {
    if (loopback) {
      try {
        await loopback.cancel();
      } catch {
        // Best-effort cleanup; never replace the original, safe error.
      }
    }
    if (error instanceof Error) throw error;
    throw new Error("Не удалось завершить подключение OpenRouter.");
  }
}
