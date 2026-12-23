import { openUrl } from "@tauri-apps/plugin-opener";
import { startTauriOAuthLoopback } from "../mcp/tauri-host";
import {
  deleteKiloOAuthSecret,
  getKiloOAuthSecret,
  isNativeDesktopHost,
  saveKiloOAuthSecret,
} from "../secure-storage";

const KILO_ISSUER = "https://uts.kiloapps.io";
const KILO_GATEWAY_RESOURCE = "https://ai-gateway.kilo.ai";
const KILO_INFERENCE_SCOPE = "kilo-gateway:inference";
const KILO_OAUTH_TIMEOUT_MS = 5 * 60 * 1000;
const ACCESS_TOKEN_REFRESH_SKEW_MS = 60 * 1000;

type OAuthLoopback = Awaited<ReturnType<typeof startTauriOAuthLoopback>>;

export interface KiloOAuthCredentials {
  clientId: string;
  accessToken: string;
  refreshToken: string;
  accessTokenExpiresAt: number;
  refreshTokenExpiresAt?: number;
}

export interface KiloOAuthDependencies {
  isNativeDesktop: () => boolean;
  startLoopback: (requestId: string, timeoutMs?: number) => Promise<OAuthLoopback>;
  openExternalUrl: (url: string) => Promise<void>;
  fetch: typeof fetch;
  getSecret: () => Promise<string | null>;
  saveSecret: (secret: string) => Promise<void>;
  deleteSecret: () => Promise<void>;
  now: () => number;
  delay: (ms: number) => Promise<void>;
}

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function createRandomToken(byteLength = 48): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(byteLength));
  return encodeBase64Url(bytes);
}

async function createS256Challenge(verifier: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(verifier),
  );
  return encodeBase64Url(new Uint8Array(digest));
}

function isKiloDynamicClientId(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 512) return false;
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      url.hostname === "uts.kiloapps.io" &&
      url.port === "" &&
      url.pathname.startsWith("/oauth/dcr/") &&
      url.search === "" &&
      url.hash === ""
    );
  } catch {
    return false;
  }
}

function parseJsonObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Kilo вернул некорректный ответ авторизации.");
  }
  return value as Record<string, unknown>;
}

async function readJsonResponse(response: Response, action: string): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new Error(`Kilo вернул некорректный ответ при ${action} (HTTP ${response.status}).`);
  }
  const payload = parseJsonObject(body);
  if (!response.ok) {
    const description =
      typeof payload.error_description === "string"
        ? payload.error_description
        : typeof payload.message === "string"
          ? payload.message
          : "";
    throw new Error(
      description
        ? `Kilo не выполнил ${action}: ${description} (HTTP ${response.status}).`
        : `Kilo не выполнил ${action} (HTTP ${response.status}).`,
    );
  }
  return payload;
}

function readInferenceToken(payload: Record<string, unknown>): {
  accessToken: string;
  expiresInSeconds: number;
} {
  const issuedTokens = Array.isArray(payload.issued_tokens)
    ? payload.issued_tokens
    : [];
  const inferenceToken = issuedTokens
    .map((item) => (item && typeof item === "object" ? item as Record<string, unknown> : null))
    .find((item) => item?.scope === KILO_INFERENCE_SCOPE);
  const hasTopLevelInferenceScope =
    typeof payload.scope === "string" &&
    payload.scope.split(/\s+/).includes(KILO_INFERENCE_SCOPE);
  const tokenRecord = inferenceToken ?? (hasTopLevelInferenceScope ? payload : null);
  const accessToken = tokenRecord?.access_token;
  const expiresInSeconds = tokenRecord?.expires_in ?? payload.expires_in;

  if (
    typeof accessToken !== "string" ||
    accessToken.length < 20 ||
    typeof expiresInSeconds !== "number" ||
    !Number.isFinite(expiresInSeconds) ||
    expiresInSeconds < 30 ||
    expiresInSeconds > 60 * 60
  ) {
    throw new Error("Kilo не выдал действующий токен с правом выполнения AI-запросов.");
  }

  return { accessToken, expiresInSeconds };
}

function parseStoredCredentials(serialized: string | null): KiloOAuthCredentials {
  if (!serialized) {
    throw new Error("Kilo не подключён. Нажми «Войти через Kilo» в настройках модели.");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(serialized);
  } catch {
    throw new Error("Данные Kilo OAuth повреждены. Подключи Kilo заново.");
  }

  const value = parseJsonObject(parsed);
  if (
    !isKiloDynamicClientId(value.clientId) ||
    typeof value.accessToken !== "string" ||
    value.accessToken.length < 20 ||
    typeof value.refreshToken !== "string" ||
    value.refreshToken.length < 20 ||
    typeof value.accessTokenExpiresAt !== "number" ||
    !Number.isFinite(value.accessTokenExpiresAt)
  ) {
    throw new Error("Данные Kilo OAuth неполные. Подключи Kilo заново.");
  }

  return {
    clientId: value.clientId,
    accessToken: value.accessToken,
    refreshToken: value.refreshToken,
    accessTokenExpiresAt: value.accessTokenExpiresAt,
    ...(typeof value.refreshTokenExpiresAt === "number" &&
    Number.isFinite(value.refreshTokenExpiresAt)
      ? { refreshTokenExpiresAt: value.refreshTokenExpiresAt }
      : {}),
  };
}

const defaultDependencies: KiloOAuthDependencies = {
  isNativeDesktop: isNativeDesktopHost,
  startLoopback: startTauriOAuthLoopback,
  openExternalUrl: openUrl,
  fetch: (...args) => globalThis.fetch(...args),
  getSecret: getKiloOAuthSecret,
  saveSecret: saveKiloOAuthSecret,
  deleteSecret: deleteKiloOAuthSecret,
  now: () => Date.now(),
  delay: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

/**
 * Connects a native NOVA installation to Kilo through Kilo's public OAuth 2.1
 * authorization-code + PKCE flow. The rotating refresh token is saved only
 * through the injected OS-Keychain storage function.
 */
export async function connectKiloOAuth(
  overrides: Partial<KiloOAuthDependencies> = {},
): Promise<void> {
  const dependencies = { ...defaultDependencies, ...overrides };

  if (!dependencies.isNativeDesktop()) {
    throw new Error(
      "Вход через Kilo доступен только в настольной NOVA: токены хранятся в Связке ключей macOS.",
    );
  }

  const codeVerifier = createRandomToken(48);
  const codeChallenge = await createS256Challenge(codeVerifier);
  const state = createRandomToken(32);
  const requestId = `kilo-${state.slice(0, 20)}`;
  let loopback: OAuthLoopback | null = null;

  try {
    // Kilo's loopback-only dynamic registration accepts ephemeral 127.0.0.1
    // ports. NOVA uses its native loopback listener so no local server is exposed
    // to the LAN and no shared client secret is needed.
    loopback = await dependencies.startLoopback(requestId, KILO_OAUTH_TIMEOUT_MS);

    const registrationResponse = await dependencies.fetch(
      `${KILO_ISSUER}/register`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_name: "NOVA",
          redirect_uris: [loopback.redirectUri],
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
          token_endpoint_auth_method: "none",
        }),
        cache: "no-store",
      },
    );
    const registration = await readJsonResponse(
      registrationResponse,
      "регистрацию NOVA",
    );
    if (!isKiloDynamicClientId(registration.client_id)) {
      throw new Error("Kilo вернул некорректный идентификатор приложения. Вход не продолжен.");
    }
    const clientId = registration.client_id;

    const authorizationUrl = new URL(`${KILO_ISSUER}/authorize`);
    authorizationUrl.searchParams.set("response_type", "code");
    authorizationUrl.searchParams.set("client_id", clientId);
    authorizationUrl.searchParams.set("redirect_uri", loopback.redirectUri);
    authorizationUrl.searchParams.set("scope", KILO_INFERENCE_SCOPE);
    authorizationUrl.searchParams.set("resource", KILO_GATEWAY_RESOURCE);
    authorizationUrl.searchParams.set("code_challenge", codeChallenge);
    authorizationUrl.searchParams.set("code_challenge_method", "S256");
    authorizationUrl.searchParams.set("state", state);

    await dependencies.openExternalUrl(authorizationUrl.toString());

    const callback = await loopback.callback;
    if (callback.get("state") !== state) {
      throw new Error("Ответ Kilo не прошёл проверку безопасности. Запусти подключение ещё раз.");
    }
    if (callback.get("iss") !== KILO_ISSUER) {
      throw new Error("Kilo вернул неожиданный адрес издателя. Подключение отклонено.");
    }
    const callbackError = callback.get("error");
    if (callbackError) {
      const description = callback.get("error_description");
      throw new Error(
        description
          ? `Kilo отменил вход: ${description}`
          : "Вход через Kilo был отменён.",
      );
    }

    const code = callback.get("code");
    if (!code) {
      throw new Error("Kilo не вернул код авторизации. Запусти подключение ещё раз.");
    }

    // Authorization codes are single-use. Do not retry this exchange after
    // a timeout or unknown response; the user must start a fresh OAuth flow.
    const tokenResponse = await dependencies.fetch(`${KILO_ISSUER}/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: clientId,
        code,
        redirect_uri: loopback.redirectUri,
        code_verifier: codeVerifier,
      }).toString(),
      cache: "no-store",
    });
    const tokenPayload = await readJsonResponse(tokenResponse, "обмен кода авторизации");
    const inference = readInferenceToken(tokenPayload);
    const refreshToken = tokenPayload.refresh_token;
    if (typeof refreshToken !== "string" || refreshToken.length < 20) {
      throw new Error(
        "Kilo не выдал обновляемый токен. Подключение не сохранено; попробуй войти ещё раз.",
      );
    }

    const refreshExpiresIn = tokenPayload.refresh_token_expires_in;
    const credentials: KiloOAuthCredentials = {
      clientId,
      accessToken: inference.accessToken,
      refreshToken,
      accessTokenExpiresAt:
        dependencies.now() + inference.expiresInSeconds * 1000,
      ...(typeof refreshExpiresIn === "number" &&
      Number.isFinite(refreshExpiresIn) &&
      refreshExpiresIn > 0
        ? { refreshTokenExpiresAt: dependencies.now() + refreshExpiresIn * 1000 }
        : {}),
    };

    // Save the access and rotating refresh token together as one Keychain value.
    await dependencies.saveSecret(JSON.stringify(credentials));
  } catch (error) {
    if (loopback) {
      try {
        await loopback.cancel();
      } catch {
        // Best-effort cleanup; preserve the original safe error.
      }
    }
    if (error instanceof Error) throw error;
    throw new Error("Не удалось завершить подключение Kilo.");
  }
}

function retryAfterMilliseconds(value: string | null): number | null {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(seconds * 1000, 30_000);
  }
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, Math.min(date - Date.now(), 30_000)) : null;
}

function createTokenEndpointBody(
  clientId: string,
  refreshToken: string,
): string {
  return new URLSearchParams({
    grant_type: "refresh_token",
    client_id: clientId,
    refresh_token: refreshToken,
    scope: KILO_INFERENCE_SCOPE,
  }).toString();
}

/**
 * Creates a single-flight token manager. A single mutex protects rotating
 * refresh tokens so concurrent model/subagent requests cannot revoke the
 * grant by presenting the same old refresh token twice.
 */
export function createKiloOAuthTokenManager(
  dependencies: Pick<
    KiloOAuthDependencies,
    "fetch" | "getSecret" | "saveSecret" | "deleteSecret" | "now" | "delay"
  >,
) {
  let refreshInFlight: Promise<string> | null = null;

  async function refreshAccessToken(
    current: KiloOAuthCredentials,
  ): Promise<string> {
    const request = async () =>
      dependencies.fetch(`${KILO_ISSUER}/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: createTokenEndpointBody(current.clientId, current.refreshToken),
        cache: "no-store",
      });

    let response: Response;
    try {
      response = await request();
    } catch {
      // The server might have committed the rotation before the connection was
      // lost. Never replay the old refresh token; require a new authorization.
      await dependencies.deleteSecret().catch(() => undefined);
      throw new Error(
        "Не удалось безопасно обновить вход Kilo. Подключи Kilo заново в настройках.",
      );
    }

    if (response.status === 429) {
      const waitMs = retryAfterMilliseconds(response.headers.get("Retry-After"));
      if (waitMs !== null && waitMs > 0) {
        await dependencies.delay(waitMs);
        try {
          response = await request();
        } catch {
          await dependencies.deleteSecret().catch(() => undefined);
          throw new Error(
            "Ответ Kilo при обновлении входа потерян. Подключи Kilo заново.",
          );
        }
      }
      if (response.status === 429) {
        // The documented short refresh cooldown leaves the current refresh
        // token valid. Keep it and let the next request retry after the delay.
        throw new Error(
          "Kilo просит подождать перед обновлением входа. Повтори запрос через несколько секунд.",
        );
      }
    }

    if (!response.ok) {
      await dependencies.deleteSecret().catch(() => undefined);
      throw new Error(
        response.status === 400
          ? "Сессия Kilo истекла или была отозвана. Подключи Kilo заново."
          : `Kilo не смог обновить вход (HTTP ${response.status}). Подключи Kilo заново.`,
      );
    }

    let payload: Record<string, unknown>;
    try {
      payload = parseJsonObject(await response.json());
    } catch {
      await dependencies.deleteSecret().catch(() => undefined);
      throw new Error(
        "Kilo вернул повреждённый ответ обновления. Подключи Kilo заново.",
      );
    }

    let inference: { accessToken: string; expiresInSeconds: number };
    try {
      inference = readInferenceToken(payload);
    } catch (error) {
      await dependencies.deleteSecret().catch(() => undefined);
      throw error;
    }

    const rotatedRefreshToken = payload.refresh_token;
    if (
      typeof rotatedRefreshToken !== "string" ||
      rotatedRefreshToken.length < 20
    ) {
      await dependencies.deleteSecret().catch(() => undefined);
      throw new Error(
        "Kilo не вернул новый обновляемый токен. Подключи Kilo заново.",
      );
    }

    const refreshExpiresIn = payload.refresh_token_expires_in;
    const nextCredentials: KiloOAuthCredentials = {
      clientId: current.clientId,
      accessToken: inference.accessToken,
      refreshToken: rotatedRefreshToken,
      accessTokenExpiresAt:
        dependencies.now() + inference.expiresInSeconds * 1000,
      ...(typeof refreshExpiresIn === "number" &&
      Number.isFinite(refreshExpiresIn) &&
      refreshExpiresIn > 0
        ? { refreshTokenExpiresAt: dependencies.now() + refreshExpiresIn * 1000 }
        : {}),
    };

    try {
      // This atomic Keychain write is the commit point for the rotated token.
      await dependencies.saveSecret(JSON.stringify(nextCredentials));
    } catch {
      await dependencies.deleteSecret().catch(() => undefined);
      throw new Error(
        "NOVA не смогла безопасно сохранить обновлённый вход Kilo. Подключи Kilo заново.",
      );
    }

    return inference.accessToken;
  }

  return {
    async getAccessToken(): Promise<string> {
      const current = parseStoredCredentials(await dependencies.getSecret());
      if (
        current.accessTokenExpiresAt >
        dependencies.now() + ACCESS_TOKEN_REFRESH_SKEW_MS
      ) {
        return current.accessToken;
      }

      if (refreshInFlight) return refreshInFlight;

      refreshInFlight = refreshAccessToken(current);
      try {
        return await refreshInFlight;
      } finally {
        refreshInFlight = null;
      }
    },
  };
}

const defaultTokenManager = createKiloOAuthTokenManager(defaultDependencies);

/** Return a valid inference token, refreshing it once under a rotating-token lock if needed. */
export function getKiloOAuthAccessToken(): Promise<string> {
  if (!isNativeDesktopHost()) {
    return Promise.reject(
      new Error("Kilo OAuth доступен только в настольной NOVA."),
    );
  }
  return defaultTokenManager.getAccessToken();
}

/**
 * Revoke the Kilo grant when reachable, then always remove the local token bundle.
 * A failed remote revocation is reported separately so the UI can say honestly
 * that the local session is gone but the server did not confirm revocation.
 */
export async function disconnectKiloOAuth(
  overrides: Partial<KiloOAuthDependencies> = {},
): Promise<{ revoked: boolean }> {
  const dependencies = { ...defaultDependencies, ...overrides };
  if (!dependencies.isNativeDesktop()) return { revoked: false };

  const serialized = await dependencies.getSecret();
  if (!serialized) {
    await dependencies.deleteSecret();
    return { revoked: false };
  }

  let revoked = false;
  try {
    const credentials = parseStoredCredentials(serialized);
    const response = await dependencies.fetch(`${KILO_ISSUER}/revoke`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: credentials.clientId,
        token: credentials.refreshToken,
      }).toString(),
      cache: "no-store",
    });
    revoked = response.ok;
  } catch {
    // Removing the local refresh token is still required even if Kilo is offline.
    revoked = false;
  }

  await dependencies.deleteSecret();
  if (await dependencies.getSecret()) {
    throw new Error("NOVA не смогла подтвердить удаление сессии Kilo из Связки ключей.");
  }
  return { revoked };
}
