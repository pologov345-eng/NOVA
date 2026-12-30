import {
  API_PROVIDER_PRESETS,
  fetchModelList,
  fetchProviderModelCapabilities,
  fetchOpenRouterKeyLimits,
  supportsModelCapabilityCatalog,
  inferModelTaskFromPrompt,
  isApiKeyOptional,
  recommendModel,
  scoreModelForTask,
  supportsModelCatalog,
  isCloudflareWorkersAIBaseUrl,
  isOpenRouterBaseUrl,
} from "./provider-config";
import type {
  ApiAuthMode,
  ApiModelMetadata,
  ApiType,
  ModelTask,
  OpenRouterKeyLimits,
} from "./provider-config";

export interface ProviderRouterProfile {
  id: string;
  name: string;
  apiType: ApiType;
  apiBaseUrl: string;
  model: string;
  apiKey?: string;
  authMode?: ApiAuthMode;
}

export interface ProviderRouterSettings {
  runtime: "api" | "localCli";
  apiType: ApiType;
  apiBaseUrl: string;
  apiKey: string;
  model: string;
  modelSelectionMode?: "automatic" | "manual";
  authMode?: ApiAuthMode;
  apiProfiles?: readonly ProviderRouterProfile[];
}

export interface ApiProviderConnection {
  id: string;
  name: string;
  source: "active" | "profile";
  apiType: ApiType;
  apiBaseUrl: string;
  apiKey: string;
  model: string;
  authMode?: ApiAuthMode;
}

export type ProviderConnectionFailureKind =
  | "auth"
  | "network"
  | "rate_limit"
  | "server";

export type ProviderRouteSelectionReason =
  | "manual"
  | "best_match"
  | "saved_model"
  | "failover";

export type ProviderRouteExclusionReason =
  | "authentication"
  | "cooldown"
  | "catalogue_unavailable"
  | "no_compatible_model"
  | "budget_exhausted";

export interface ProviderRouteExclusion {
  providerName: string;
  reason: ProviderRouteExclusionReason;
  failureKind?: ProviderConnectionFailureKind;
}

export interface ProviderRouteSelection {
  connection: ApiProviderConnection;
  model: string;
  method: "automatic" | "fallback" | "manual";
  task: ModelTask;
  /** Safe decision context for the chat; never contains credentials or request data. */
  selectionReason?: ProviderRouteSelectionReason;
  excludedProviders?: ProviderRouteExclusion[];
}

interface ProviderConnectionHealth {
  failedAt: number;
  unhealthyUntil: number;
  kind: ProviderConnectionFailureKind;
}

const PROVIDER_FAILURE_COOLDOWN_MS: Record<ProviderConnectionFailureKind, number> = {
  auth: 15 * 60 * 1000,
  network: 90 * 1000,
  rate_limit: 60 * 1000,
  server: 90 * 1000,
};

const providerConnectionHealth = new Map<string, ProviderConnectionHealth>();

/** Temporarily suppress a provider after a real request failed. Health is memory-only. */
export function recordProviderConnectionFailure(
  connection: ApiProviderConnection,
  kind: ProviderConnectionFailureKind,
  now = Date.now(),
): void {
  const key = connectionCacheKey(connection);
  providerConnectionHealth.set(key, {
    failedAt: now,
    unhealthyUntil: now + PROVIDER_FAILURE_COOLDOWN_MS[kind],
    kind,
  });
  while (providerConnectionHealth.size > MAX_CACHED_CATALOGS) {
    const oldestKey = providerConnectionHealth.keys().next().value;
    if (!oldestKey) break;
    providerConnectionHealth.delete(oldestKey);
  }
}

/** Clear a temporary provider failure after a complete successful run. */
export function recordProviderConnectionSuccess(
  connection: ApiProviderConnection,
): void {
  providerConnectionHealth.delete(connectionCacheKey(connection));
}

/** Clear transient router state for tests and explicit provider resets. */
export function clearProviderConnectionHealth(): void {
  providerConnectionHealth.clear();
}

function activeProviderHealth(
  connection: ApiProviderConnection,
  now: number,
): ProviderConnectionHealth | null {
  const key = connectionCacheKey(connection);
  const health = providerConnectionHealth.get(key);
  if (!health) return null;
  if (health.unhealthyUntil <= now) {
    providerConnectionHealth.delete(key);
    return null;
  }
  return health;
}

function providerUnhealthyUntil(
  connection: ApiProviderConnection,
  now: number,
): number {
  return activeProviderHealth(connection, now)?.unhealthyUntil ?? 0;
}

function safeProviderDisplayName(connection: ApiProviderConnection): string {
  return (
    connection.name
      .replace(/[\u0000-\u001f\u007f]/g, "")
      .trim()
      .slice(0, 64) || "AI-провайдер"
  );
}

type FetchModels = (
  apiType: ApiType,
  apiBaseUrl: string,
  apiKey: string,
  signal?: AbortSignal,
) => Promise<string[]>;

type FetchModelCapabilities = (
  apiType: ApiType,
  apiBaseUrl: string,
  apiKey: string,
  signal?: AbortSignal,
) => Promise<ApiModelMetadata[]>;

type FetchOpenRouterKeyLimits = (
  apiType: ApiType,
  apiBaseUrl: string,
  apiKey: string,
  signal?: AbortSignal,
) => Promise<OpenRouterKeyLimits>;

type OpenRouterBudgetCheck =
  | { status: "available" | "unknown" }
  | { status: "exhausted"; message: string };

async function checkOpenRouterBudget(
  connection: ApiProviderConnection,
  fetchLimits: FetchOpenRouterKeyLimits,
  signal?: AbortSignal,
): Promise<OpenRouterBudgetCheck> {
  if (!isOpenRouterBaseUrl(connection.apiType, connection.apiBaseUrl)) {
    return { status: "available" };
  }

  let limits: OpenRouterKeyLimits;
  try {
    limits = await fetchLimits(
      connection.apiType,
      connection.apiBaseUrl,
      connection.apiKey,
      signal,
    );
  } catch (error) {
    if (signal?.aborted || (error instanceof Error && error.name === "AbortError")) {
      throw error;
    }
    // The provider remains authoritative. A temporary failure to inspect the
    // budget must not be misreported as an exhausted account/key.
    return { status: "unknown" };
  }

  const exhaustedReasons: string[] = [];
  if (typeof limits.limitRemaining === "number" && limits.limitRemaining <= 0) {
    exhaustedReasons.push(
      limits.limitReset
        ? `лимит API-ключа исчерпан (сброс: ${limits.limitReset})`
        : "лимит API-ключа исчерпан",
    );
  }
  if (
    typeof limits.effectiveBudget?.remainingUsd === "number" &&
    limits.effectiveBudget.remainingUsd <= 0
  ) {
    exhaustedReasons.push(
      limits.effectiveBudget.scope
        ? `исчерпан действующий бюджет (${limits.effectiveBudget.scope})`
        : "исчерпан действующий бюджет",
    );
  }

  return exhaustedReasons.length > 0
    ? {
        status: "exhausted",
        message: `OpenRouter сообщает: ${exhaustedReasons.join("; ")}. Проверь лимит ключа или дождись сброса бюджета перед новым запросом.`,
      }
    : { status: "available" };
}

export interface ProviderRouteRequirements {
  /** Input modalities that must be explicitly present in the provider catalogue. */
  inputModalities?: readonly string[];
  /** Request parameters (for example, tools) that must be explicitly advertised. */
  requiredParameters?: readonly string[];
}

export interface ProviderRouteAttachmentMetadata {
  type: string;
  mimeType?: string | null;
}

/** Requirements shared by initial runs, retries, continuations and agent failover. */
export function createAgentProviderRouteRequirements(
  attachments: readonly ProviderRouteAttachmentMetadata[] = [],
): ProviderRouteRequirements {
  const inputModalities = new Set<string>();
  for (const attachment of attachments) {
    const mimeType = attachment.mimeType?.toLowerCase() ?? "";
    if (attachment.type === "image" || mimeType.startsWith("image/")) {
      inputModalities.add("image");
    } else if (mimeType === "application/pdf") {
      inputModalities.add("file");
    }
  }
  return {
    inputModalities: Array.from(inputModalities),
    requiredParameters: ["tools"],
  };
}

const MODEL_CATALOG_TTL_MS = 3 * 60 * 1000;
const MAX_CACHED_CATALOGS = 64;
const MAX_ROUTABLE_CONNECTIONS = 12;
const PROVIDER_CATALOG_CONCURRENCY = 4;

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  signal: AbortSignal | undefined,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const runWorker = async () => {
    while (true) {
      if (signal?.aborted) {
        throw new DOMException("The operation was aborted.", "AbortError");
      }
      const index = cursor++;
      if (index >= items.length) return;
      results[index] = await worker(items[index], index);
    }
  };
  await Promise.all(
    Array.from(
      { length: Math.min(Math.max(1, concurrency), items.length) },
      () => runWorker(),
    ),
  );
  return results;
}

// The catalogue cache is memory-only. API secrets are part of the cache key,
// but are never written to settings, localStorage, logs, or diagnostics.
const modelCatalogCache = new Map<string, { models: string[]; expiresAt: number }>();
const modelCapabilitiesCache = new Map<string, { models: ApiModelMetadata[]; expiresAt: number }>();

function normalizedBaseUrl(value: string): string {
  return value.trim().replace(/\/+$/, "").toLowerCase();
}

const KILO_GATEWAY_BASE_URL = "https://ai-gateway.kilo.ai/api/v1";

function isKiloOAuthConnection(connection: ApiProviderConnection): boolean {
  return (
    connection.authMode === "kiloOAuth" &&
    connection.apiType === "openai-compatible" &&
    normalizedBaseUrl(connection.apiBaseUrl) === normalizedBaseUrl(KILO_GATEWAY_BASE_URL)
  );
}

function connectionCacheKey(connection: ApiProviderConnection): string {
  return [
    connection.apiType,
    normalizedBaseUrl(connection.apiBaseUrl),
    connection.authMode === "kiloOAuth" ? "oauth:kilo" : connection.apiKey,
  ].join("\u0000");
}

async function resolveConnectionCredentials(
  connection: ApiProviderConnection,
  resolveKiloOAuthAccessToken?: () => Promise<string>,
): Promise<ApiProviderConnection> {
  if (connection.authMode !== "kiloOAuth") return connection;
  if (!isKiloOAuthConnection(connection)) {
    throw new Error("Kilo OAuth разрешён только для официального адреса AI Gateway.");
  }
  const getAccessToken =
    resolveKiloOAuthAccessToken ??
    (await import("./kilo-oauth")).getKiloOAuthAccessToken;
  const apiKey = await getAccessToken();
  if (!apiKey.trim()) {
    throw new Error("Kilo не выдал токен для выполнения AI-запросов. Подключи Kilo заново.");
  }
  return { ...connection, apiKey };
}

function providerCatalogFailureKind(
  error: unknown,
): ProviderConnectionFailureKind | null {
  const candidate =
    error && typeof error === "object"
      ? (error as { status?: unknown; statusCode?: unknown; message?: unknown })
      : undefined;
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : typeof candidate?.message === "string"
          ? candidate.message
          : "";
  const status =
    typeof candidate?.statusCode === "number"
      ? candidate.statusCode
      : typeof candidate?.status === "number"
        ? candidate.status
        : Number(message.match(/\bHTTP\s+(\d{3})\b/i)?.[1]) || undefined;

  if (
    status === 401 ||
    status === 403 ||
    /unauthori[sz]ed|forbidden|invalid api key|authentication failed/i.test(message)
  ) {
    return "auth";
  }
  if (status === 429 || /rate.?limit|too many requests/i.test(message)) {
    return "rate_limit";
  }
  if (
    (status !== undefined && status >= 500) ||
    /server error|temporarily unavailable/i.test(message)
  ) {
    return "server";
  }
  if (
    status === 408 ||
    error instanceof TypeError ||
    /network|timeout|timed out|failed to fetch|ECONNRESET|ECONNREFUSED|ENOTFOUND|DNS/i.test(message)
  ) {
    return "network";
  }
  return null;
}

function connectionIdentityKey(connection: ApiProviderConnection): string {
  // A saved profile with another model at the same endpoint is a distinct
  // fallback choice, even though its model catalogue can share the same cache.
  return [connectionCacheKey(connection), connection.model.trim()].join("\u0000");
}

function isValidConnection(connection: ApiProviderConnection): boolean {
  if (!connection.apiBaseUrl.trim()) return false;
  try {
    const url = new URL(connection.apiBaseUrl);
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  } catch {
    return false;
  }
  return Boolean(
    isKiloOAuthConnection(connection) ||
      connection.apiKey.trim() ||
      isApiKeyOptional(connection.apiType, connection.apiBaseUrl),
  );
}

function providerLabel(apiType: ApiType, apiBaseUrl: string): string {
  if (apiType === "openai-compatible" && isCloudflareWorkersAIBaseUrl(apiBaseUrl)) {
    return "Cloudflare Workers AI";
  }
  const normalized = normalizedBaseUrl(apiBaseUrl);
  return (
    API_PROVIDER_PRESETS.find(
      (preset) =>
        preset.apiType === apiType &&
        normalizedBaseUrl(preset.baseUrl) === normalized,
    )?.label ?? "Собственный API"
  );
}

/** Returns the active connection plus distinct, authenticated saved profiles. */
export function getRoutableProviderConnections(
  settings: ProviderRouterSettings,
): ApiProviderConnection[] {
  if (settings.runtime !== "api") return [];

  const active: ApiProviderConnection = {
    id: "active",
    name: providerLabel(settings.apiType, settings.apiBaseUrl),
    source: "active",
    apiType: settings.apiType,
    apiBaseUrl: settings.apiBaseUrl,
    apiKey: settings.apiKey,
    model: settings.model,
    authMode: settings.authMode ?? "apiKey",
  };

  const candidates: ApiProviderConnection[] = [
    active,
    ...(settings.apiProfiles ?? []).map((profile) => ({
      id: profile.id,
      name: profile.name.trim() || "Сохранённое подключение",
      source: "profile" as const,
      apiType: profile.apiType,
      apiBaseUrl: profile.apiBaseUrl,
      apiKey: profile.apiKey ?? "",
      model: profile.model,
      authMode: profile.authMode ?? "apiKey",
    })),
  ];

  const seen = new Set<string>();
  const result: ApiProviderConnection[] = [];
  for (const candidate of candidates) {
    if (!isValidConnection(candidate)) continue;
    const key = connectionIdentityKey(candidate);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(candidate);
    if (result.length >= MAX_ROUTABLE_CONNECTIONS) break;
  }
  return result;
}

async function readModelCapabilities(
  connection: ApiProviderConnection,
  fetchCapabilities: FetchModelCapabilities,
  now: number,
  signal?: AbortSignal,
): Promise<ApiModelMetadata[]> {
  const key = connectionCacheKey(connection);
  const cached = modelCapabilitiesCache.get(key);
  if (cached && cached.expiresAt > now) return cached.models;

  const models = await fetchCapabilities(
    connection.apiType,
    connection.apiBaseUrl,
    connection.apiKey,
    signal,
  );
  if (signal?.aborted) {
    throw new DOMException("The operation was aborted.", "AbortError");
  }

  modelCapabilitiesCache.set(key, {
    models: [...models],
    expiresAt: now + MODEL_CATALOG_TTL_MS,
  });
  while (modelCapabilitiesCache.size > MAX_CACHED_CATALOGS) {
    const oldestKey = modelCapabilitiesCache.keys().next().value;
    if (!oldestKey) break;
    modelCapabilitiesCache.delete(oldestKey);
  }
  return models;
}

function modelMeetsRequirements(
  model: ApiModelMetadata,
  requirements: ProviderRouteRequirements,
): boolean {
  const requiredInputs = requirements.inputModalities ?? [];
  const requiredParameters = requirements.requiredParameters ?? [];
  if (requiredInputs.some((modality) => !model.inputModalities?.includes(modality))) {
    return false;
  }
  if (requiredParameters.some((parameter) => !model.supportedParameters?.includes(parameter))) {
    return false;
  }
  return true;
}

async function readModelCatalog(
  connection: ApiProviderConnection,
  fetchModels: FetchModels,
  now: number,
  signal?: AbortSignal,
): Promise<string[]> {
  const key = connectionCacheKey(connection);
  const cached = modelCatalogCache.get(key);
  if (cached && cached.expiresAt > now) return cached.models;

  const models = await fetchModels(
    connection.apiType,
    connection.apiBaseUrl,
    connection.apiKey,
    signal,
  );
  if (signal?.aborted) {
    throw new DOMException("The operation was aborted.", "AbortError");
  }

  modelCatalogCache.set(key, {
    models: [...models],
    expiresAt: now + MODEL_CATALOG_TTL_MS,
  });
  while (modelCatalogCache.size > MAX_CACHED_CATALOGS) {
    const oldestKey = modelCatalogCache.keys().next().value;
    if (!oldestKey) break;
    modelCatalogCache.delete(oldestKey);
  }
  return models;
}

/**
 * Chooses one connected provider for one task. It only reads provider catalogues;
 * the user's prompt is sent to the single selected connection by the generator.
 */
export async function selectProviderForTask(input: {
  settings: ProviderRouterSettings;
  prompt: string;
  signal?: AbortSignal;
  fetchModels?: FetchModels;
  fetchModelCapabilities?: FetchModelCapabilities;
  fetchOpenRouterKeyLimits?: FetchOpenRouterKeyLimits;
  requirements?: ProviderRouteRequirements;
  resolveKiloOAuthAccessToken?: () => Promise<string>;
  now?: () => number;
}): Promise<ProviderRouteSelection | null> {
  const { settings, prompt, signal } = input;
  const requirements = input.requirements;
  const hasRequirements = Boolean(
    (requirements?.inputModalities?.length ?? 0) > 0 ||
    (requirements?.requiredParameters?.length ?? 0) > 0,
  );
  const task = inferModelTaskFromPrompt(prompt);
  const connections = getRoutableProviderConnections(settings);
  const active = connections.find((connection) => connection.source === "active");

  if (settings.runtime !== "api") return null;
  if ((settings.modelSelectionMode ?? "automatic") === "manual") {
    if (!active?.model.trim()) {
      throw Object.assign(
        new Error("В ручном режиме укажи активного провайдера и конкретную модель в настройках NOVA."),
        { statusCode: 400, retryable: false },
      );
    }
    const resolvedActive = await resolveConnectionCredentials(
      active,
      input.resolveKiloOAuthAccessToken,
    );
    if (isOpenRouterBaseUrl(resolvedActive.apiType, resolvedActive.apiBaseUrl)) {
      const budget = await checkOpenRouterBudget(
        resolvedActive,
        input.fetchOpenRouterKeyLimits ?? fetchOpenRouterKeyLimits,
        signal,
      );
      if (budget.status === "exhausted") {
        throw Object.assign(
          new Error(budget.message),
          { statusCode: 402, retryable: false, providerBudgetExceeded: true },
        );
      }
    }
    return {
      connection: resolvedActive,
      model: active.model,
      method: "manual",
      task,
      selectionReason: "manual",
      excludedProviders: [],
    };
  }
  if (connections.length === 0) {
    throw Object.assign(
      new Error("Нет подключённого API-провайдера. Открой настройки модели и подключи облачный сервис или локальную модель."),
      { statusCode: 400, retryable: false },
    );
  }

  if (signal?.aborted) {
    throw new DOMException("The operation was aborted.", "AbortError");
  }

  const fetchModels = input.fetchModels ?? fetchModelList;
  const fetchKeyLimits = input.fetchOpenRouterKeyLimits ?? fetchOpenRouterKeyLimits;
  const now = input.now?.() ?? Date.now();
  const excludedByConnectionId = new Map<string, ProviderRouteExclusion>();
  const excludeProvider = (
    connection: ApiProviderConnection,
    reason: ProviderRouteExclusionReason,
    failureKind?: ProviderConnectionFailureKind,
  ) => {
    excludedByConnectionId.set(connection.id, {
      providerName: safeProviderDisplayName(connection),
      reason,
      ...(failureKind ? { failureKind } : {}),
    });
  };
  connections.forEach((connection) => {
    const health = activeProviderHealth(connection, now);
    if (health) excludeProvider(connection, "cooldown", health.kind);
  });
  const healthyConnections = connections.filter(
    (connection) => providerUnhealthyUntil(connection, now) === 0,
  );
  if (healthyConnections.length === 0) {
    const nextAvailableAt = Math.min(
      ...connections.map((connection) => providerUnhealthyUntil(connection, now)),
    );
    const retryAfterMs = Math.max(0, nextAvailableAt - now);
    const retryAfterSeconds = Math.max(1, Math.ceil(retryAfterMs / 1000));
    throw Object.assign(
      new Error(
        `Все подключённые AI-провайдеры временно недоступны. NOVA сможет проверить их снова примерно через ${retryAfterSeconds} сек.`,
      ),
      { statusCode: 503, retryable: true, retryAfterMs },
    );
  }
  // Do not probe a provider while its cooldown is active. Retry will
  // automatically consider it again after the earliest cooldown expires.
  const connectionsToEvaluate = healthyConnections;
  const capabilityRoutingActive =
    hasRequirements && connections.some((connection) =>
      supportsModelCapabilityCatalog(connection.apiType, connection.apiBaseUrl),
    );

  const evaluated = await mapWithConcurrency(
    connectionsToEvaluate,
    PROVIDER_CATALOG_CONCURRENCY,
    signal,
    async (connection, index) => {
      const connectionHasCapabilityCatalog =
        hasRequirements && supportsModelCapabilityCatalog(connection.apiType, connection.apiBaseUrl);
      if (capabilityRoutingActive && !connectionHasCapabilityCatalog) {
        // Do not bypass an explicit capability requirement by silently routing
        // to a provider whose model metadata cannot verify the requested feature.
        excludeProvider(connection, "no_compatible_model");
        return null;
      }

      let resolvedConnection: ApiProviderConnection;
      try {
        resolvedConnection = await resolveConnectionCredentials(
          connection,
          input.resolveKiloOAuthAccessToken,
        );
      } catch (error) {
        if (signal?.aborted) throw error;
        if (connection.source === "profile") {
          const failureKind = providerCatalogFailureKind(error);
          excludeProvider(
            connection,
            failureKind === "auth" ? "authentication" : "catalogue_unavailable",
            failureKind ?? undefined,
          );
          return null;
        }
        throw error;
      }

      if (isOpenRouterBaseUrl(resolvedConnection.apiType, resolvedConnection.apiBaseUrl)) {
        const budget = await checkOpenRouterBudget(resolvedConnection, fetchKeyLimits, signal);
        if (budget.status === "exhausted") {
          excludeProvider(connection, "budget_exhausted");
          return null;
        }
      }

      let models: string[] = [];
      let catalogAvailable = false;
      let catalogRequestFailed = false;
      let catalogFailureKind: ProviderConnectionFailureKind | null = null;
      const capabilityCatalogRequired = connectionHasCapabilityCatalog;

      if (capabilityCatalogRequired) {
        try {
          const fetchCapabilities = input.fetchModelCapabilities ?? fetchProviderModelCapabilities;
          const metadata = await readModelCapabilities(resolvedConnection, fetchCapabilities, now, signal);
          models = metadata.filter((model) => modelMeetsRequirements(model, requirements ?? {})).map((model) => model.id);
          catalogAvailable = models.length > 0;
          if (!catalogAvailable) {
            // An absent capability field is unknown, not proof of support.
            excludeProvider(connection, "no_compatible_model");
            return null;
          }
        } catch (error) {
          if (signal?.aborted) throw error;
          catalogFailureKind = providerCatalogFailureKind(error);
          if (catalogFailureKind === "auth") {
            recordProviderConnectionFailure(connection, "auth", now);
            excludeProvider(connection, "authentication", "auth");
            return null;
          }
          catalogRequestFailed = true;
        }
      } else if (supportsModelCatalog(resolvedConnection.apiType, resolvedConnection.apiBaseUrl)) {
        try {
          models = await readModelCatalog(resolvedConnection, fetchModels, now, signal);
          catalogAvailable = models.length > 0;
        } catch (error) {
          if (signal?.aborted) throw error;
          catalogFailureKind = providerCatalogFailureKind(error);
          if (catalogFailureKind === "auth") {
            // Only a rejected credential is conclusive enough to poison this
            // connection across runs. A catalogue network/server/rate-limit
            // failure may be isolated to GET /models; skip this profile for the
            // current selection but let the next run probe it again.
            recordProviderConnectionFailure(connection, "auth", now);
            excludeProvider(connection, "authentication", "auth");
            return null;
          }
          catalogRequestFailed = true;
        }
      }

      // A saved profile with an unsupported/unreachable catalogue is not trusted
      // as an automatic destination. The active connection may still use its
      // explicitly configured model when the catalogue endpoint itself is
      // unavailable (for example, an unsupported /models route).
      if (catalogRequestFailed && (connection.source === "profile" || capabilityCatalogRequired)) {
        excludeProvider(
          connection,
          "catalogue_unavailable",
          catalogFailureKind ?? undefined,
        );
        return null;
      }

      const recommended = catalogAvailable
        ? recommendModel(models, connection.apiType, task)
        : null;
      const model = recommended ?? resolvedConnection.model.trim();
      if (!model) {
        excludeProvider(connection, "no_compatible_model");
        return null;
      }

      const method = recommended ? "automatic" as const : "fallback" as const;
      const score =
        scoreModelForTask(model, resolvedConnection.apiType, task) -
        (method === "fallback" ? 8 : 0);

      return { connection: resolvedConnection, model, method, score, index };
    },
  );

  const eligible = evaluated.filter(
    (candidate): candidate is NonNullable<typeof candidate> => candidate !== null,
  );
  eligible.sort(
    (a, b) =>
      // A model seen in a live provider catalogue outranks a saved fallback.
      // Within the same confidence tier, compare task fit and then prefer active.
      Number(b.method === "automatic") - Number(a.method === "automatic") ||
      b.score - a.score ||
      Number(b.connection.source === "active") -
        Number(a.connection.source === "active") ||
      a.index - b.index,
  );

  const best = eligible[0];
  const excludedProviders = connections.flatMap((connection) => {
    const excluded = excludedByConnectionId.get(connection.id);
    return excluded ? [excluded] : [];
  });
  if (!best && connections.length > 0) {
    const capabilityCheckUnavailable =
      capabilityRoutingActive &&
      excludedProviders.some((provider) =>
        provider.reason === "no_compatible_model" ||
        provider.reason === "catalogue_unavailable",
      );
    const budgetExhausted = excludedProviders.some(
      (provider) => provider.reason === "budget_exhausted",
    );
    throw Object.assign(
      new Error(
        budgetExhausted
          ? "Все подключённые OpenRouter-ключи исчерпали доступный лимит или действующий бюджет. Увеличь лимит, дождись сброса или подключи другого провайдера."
          : capabilityCheckUnavailable
            ? "NOVA could not verify a connected model that supports the required input modality and tools. Refresh the provider model catalogue or choose a compatible model manually."
            : "NOVA could not find an available connected provider with a usable model. Check the saved provider connections and retry.",
      ),
      {
        statusCode: budgetExhausted ? 402 : 503,
        retryable: !budgetExhausted,
        ...(budgetExhausted ? { providerBudgetExceeded: true } : {}),
      },
    );
  }
  return best
    ? {
        connection: best.connection,
        model: best.model,
        method: best.method,
        task,
        selectionReason:
          excludedProviders.length > 0
            ? "failover"
            : best.method === "automatic"
              ? "best_match"
              : "saved_model",
        excludedProviders,
      }
    : null;
}

/** Clears the in-memory catalogue cache (used by tests and explicit reset flows). */
export function clearProviderModelCatalogCache(): void {
  modelCatalogCache.clear();
  modelCapabilitiesCache.clear();
}
