import { useState, useEffect, useCallback, useRef } from "react";
import { CheckCircle2, Key, RefreshCw, FlaskConical, Sparkles } from "lucide-react";
import { useSettingsStore } from "../../../store/settings";
import type { AISettings } from "../../../store/settings";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import {
  fetchModelList,
  fetchOpenRouterKeyLimits,
  isOpenRouterBaseUrl,
  API_PROVIDER_PRESETS,
  defaultModelForApiType,
  DEFAULT_BASE_URLS,
  resolveBaseURL,
  isApiKeyOptional,
  supportsModelCatalog,
  detectApiTypeForBaseUrl,
  testModelConnection,
  recommendModel,
  buildCloudflareWorkersAIBaseUrl,
  getCloudflareWorkersAIAccountId,
  isCloudflareWorkersAIBaseUrl,
} from "@/lib/ai/provider-config";
import type { ApiType, OpenRouterKeyLimits } from "@/lib/ai/provider-config";
import { useT } from "../../../i18n";
import type { ModelFieldErrors } from "../SettingsDialog";
import { CapsuleGroup } from "@/components/ui/capsule-group";
import { LocalAgentSettings } from "./LocalAgentSettings";
import { isLocalAgentHost } from "../../../lib/local-agent/tauri";
import {
  deleteKiloOAuthSecret,
  getKiloOAuthSecret,
  saveActiveApiSecret,
  saveKiloOAuthSecret,
  useApiSecretStorageStatusStore,
  isNativeDesktopHost,
} from "../../../lib/secure-storage";
import { connectOpenRouterOAuth } from "../../../lib/ai/openrouter-oauth";
import {
  connectKiloOAuth,
  disconnectKiloOAuth,
  getKiloOAuthAccessToken,
} from "../../../lib/ai/kilo-oauth";


type ApiConnectionProfile = NonNullable<AISettings["apiProfiles"]>[number];

function normalizedProfileUrl(value: string): string {
  return value.trim().replace(/\/+$/, "");
}

function formatOpenRouterUsd(value: number): string {
  return new Intl.NumberFormat("ru-RU", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 4,
  }).format(value);
}

function formatOpenRouterResetPeriod(value: string): string {
  switch (value) {
    case "daily": return "ежедневно";
    case "weekly": return "еженедельно";
    case "monthly": return "ежемесячно";
    default: return value;
  }
}

function createApiProfileId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `api-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function apiProfileDisplayName(settings: AISettings): string {
  const preset = API_PROVIDER_PRESETS.find((item) => {
    if (item.id === "cloudflare-workers-ai") {
      return settings.apiType === item.apiType && isCloudflareWorkersAIBaseUrl(settings.apiBaseUrl);
    }
    return settings.apiType === item.apiType &&
      normalizedProfileUrl(item.baseUrl) === normalizedProfileUrl(settings.apiBaseUrl);
  });
  if (preset) return preset.label;
  try {
    return new URL(settings.apiBaseUrl).hostname || "Custom API";
  } catch {
    return "Custom API";
  }
}

/** Adds or updates a verified connection so the global Model Router can use it. */
function upsertApiConnectionProfile(
  profiles: ApiConnectionProfile[],
  settings: AISettings,
): ApiConnectionProfile[] {
  const baseUrl = normalizedProfileUrl(settings.apiBaseUrl);
  if (!baseUrl) return profiles;
  const apiKey = settings.apiKey ?? "";
  const authMode = settings.authMode ?? "apiKey";
  const existingIndex = profiles.findIndex((profile) =>
    profile.apiType === settings.apiType &&
    normalizedProfileUrl(profile.apiBaseUrl) === baseUrl &&
    (profile.apiKey ?? "") === apiKey &&
    (profile.authMode ?? "apiKey") === authMode
  );
  const existing = existingIndex >= 0 ? profiles[existingIndex] : undefined;
  const baseName = existing?.name ?? apiProfileDisplayName(settings);
  const nameTaken = (candidate: string) => profiles.some((profile, index) =>
    index !== existingIndex && profile.name.toLocaleLowerCase() === candidate.toLocaleLowerCase()
  );
  let name = baseName;
  if (!existing && nameTaken(name)) {
    let suffix = 2;
    while (nameTaken(`${baseName} ${suffix}`)) suffix += 1;
    name = `${baseName} ${suffix}`;
  }
  const nextProfile: ApiConnectionProfile = {
    id: existing?.id ?? createApiProfileId(),
    name,
    apiType: settings.apiType,
    apiBaseUrl: settings.apiBaseUrl,
    model: settings.model,
    apiKey,
    authMode,
  };
  return existingIndex >= 0
    ? profiles.map((profile, index) => index === existingIndex ? nextProfile : profile)
    : [...profiles, nextProfile];
}

const API_ENDPOINTS: Record<ApiType, string> = {
  "openai-compatible": "/chat/completions",
  openai: "/responses",
  anthropic: "/messages",
  google: "/models",
};

const PRIMARY_PROVIDER_IDS = new Set([
  "openai",
  "anthropic",
  "google",
  "openrouter",
  "deepseek",
  "groq",
  "arena",
  "cerebras",
  "cloudflare-workers-ai",
]);

type ModelFetchErrorMessages = {
  unauthorized: string;
  forbidden: string;
  notFound: string;
  rateLimited: string;
  server: string;
  timeout: string;
  tooLarge: string;
  invalidResponse: string;
  network: string;
  generic: string;
};

function getModelFetchErrorMessage(
  error: unknown,
  messages: ModelFetchErrorMessages,
): string {
  const message = error instanceof Error ? error.message : String(error);
  const status = /^HTTP (\d{3})$/.exec(message)?.[1];

  if (status === "401") return messages.unauthorized;
  if (status === "403") return messages.forbidden;
  if (status === "404") return messages.notFound;
  if (status === "429") return messages.rateLimited;
  if (status && Number(status) >= 500) return messages.server;
  if (error instanceof Error && error.name === "AbortError") return messages.timeout;
  if (message.toLowerCase().includes("too large")) return messages.tooLarge;
  if (error instanceof SyntaxError) return messages.invalidResponse;
  if (error instanceof TypeError) return messages.network;
  return messages.generic;
}

const MODEL_TEST_RECORD_KEY = "nova.model-test-record.v1";

function clearModelTestRecord() {
  try { window.localStorage.removeItem(MODEL_TEST_RECORD_KEY); } catch { /* storage may be unavailable */ }
}

function persistModelTestRecord(record: {
  apiType: ApiType;
  apiBaseUrl: string;
  model: string;
  success: boolean;
  checkedAt: number;
}) {
  try { window.localStorage.setItem(MODEL_TEST_RECORD_KEY, JSON.stringify(record)); } catch { /* storage may be unavailable */ }
}

interface ModelTabProps {
  formData: AISettings;
  setFormData: (v: AISettings) => void;
  errors?: ModelFieldErrors;
  runtimeChangeLocked?: boolean;
  onSaveConnection?: (settings: AISettings) => boolean;
  onDisconnectConnection?: (settings: AISettings) => void;
}

export function ModelTab({
  formData,
  setFormData,
  errors = {},
  runtimeChangeLocked = false,
  onSaveConnection,
  onDisconnectConnection,
}: ModelTabProps) {
  const t = useT();
  const secretStorageStatus = useApiSecretStorageStatusStore((state) => state.status);
  const secretStorageHint =
    secretStorageStatus === "secure"
      ? t.settings.apiProfiles.storageDesktopHint
      : secretStorageStatus === "unavailable"
        ? t.settings.apiProfiles.storageUnavailableHint
        : secretStorageStatus === "checking"
          ? t.settings.apiProfiles.storageCheckingHint
          : t.settings.apiProfiles.storageBrowserHint;
  const modelCache = useSettingsStore((s) => s.modelCache);
  const setModelCache = useSettingsStore((s) => s.setModelCache);
  const clearModelCache = useSettingsStore((s) => s.clearModelCache);
  const localCliHostObservation = useSettingsStore(
    (s) => s.localCliObservationCache.host,
  );
  const ensureLocalCliHostObservation = useSettingsStore(
    (s) => s.ensureLocalCliHostObservation,
  );

  const isKiloOAuthConnection =
    formData.authMode === "kiloOAuth" &&
    formData.apiType === "openai-compatible" &&
    formData.apiBaseUrl.replace(/\/+$/, "") === "https://ai-gateway.kilo.ai/api/v1";
  const canUseKiloOAuth = isKiloOAuthConnection && isNativeDesktopHost();
  const isOpenRouterConnection = isOpenRouterBaseUrl(formData.apiType, formData.apiBaseUrl);
  const canUseProviderCredentials = Boolean(
    formData.apiKey.trim() ||
      isApiKeyOptional(formData.apiType, formData.apiBaseUrl) ||
      canUseKiloOAuth,
  );
  const modelCacheApiKey = isKiloOAuthConnection ? "oauth:kilo" : formData.apiKey;
  const canFetchModelCatalog = supportsModelCatalog(
    formData.apiType,
    formData.apiBaseUrl,
  );
  const cacheHit =
    canFetchModelCatalog &&
    modelCache &&
    modelCache.apiType === formData.apiType &&
    modelCache.apiBaseUrl === formData.apiBaseUrl &&
    modelCache.apiKey === modelCacheApiKey;

  const [models, setModels] = useState<string[]>(
    cacheHit ? modelCache.models : [],
  );
  const [fetchFailed, setFetchFailed] = useState(!cacheHit);
  const [isLoading, setIsLoading] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [isTestingModel, setIsTestingModel] = useState(false);
  const [openRouterKeyLimits, setOpenRouterKeyLimits] = useState<OpenRouterKeyLimits | null>(null);
  const [openRouterKeyLimitsError, setOpenRouterKeyLimitsError] = useState<string | null>(null);
  const [isCheckingOpenRouterKeyLimits, setIsCheckingOpenRouterKeyLimits] = useState(false);
  const [modelTestResult, setModelTestResult] = useState<string | null>(null);
  const [modelTestError, setModelTestError] = useState<string | null>(null);
  const [connectionSaveStatus, setConnectionSaveStatus] = useState<string | null>(null);
  const [isSavingConnection, setIsSavingConnection] = useState(false);
  const [isConnectingOpenRouter, setIsConnectingOpenRouter] = useState(false);
  const [openRouterOAuthStatus, setOpenRouterOAuthStatus] = useState<string | null>(null);
  const [isConnectingKilo, setIsConnectingKilo] = useState(false);
  const [kiloOAuthStatus, setKiloOAuthStatus] = useState<string | null>(null);
  const [isDisconnectingKilo, setIsDisconnectingKilo] = useState(false);
  const openRouterFreeRequests = openRouterKeyLimits?.freeModelDailyRequests;
  const openRouterFreeRemaining = openRouterFreeRequests
    ? openRouterFreeRequests.remaining ??
      (typeof openRouterFreeRequests.used === "number" && typeof openRouterFreeRequests.limit === "number"
        ? Math.max(0, openRouterFreeRequests.limit - openRouterFreeRequests.used)
        : undefined)
    : undefined;

  const [isCheckingLocalCliHost, setIsCheckingLocalCliHost] = useState(
    !localCliHostObservation,
  );
  const modelRequestControllerRef = useRef<AbortController | null>(null);
  const openRouterLimitsRequestRef = useRef<AbortController | null>(null);
  const [profileName, setProfileName] = useState("");
  const [selectedProfileId, setSelectedProfileId] = useState("");
  const [cloudflareAccountIdInput, setCloudflareAccountIdInput] = useState("");
  const apiProfiles = formData.apiProfiles ?? [];

  useEffect(() => {
    openRouterLimitsRequestRef.current?.abort();
    openRouterLimitsRequestRef.current = null;
    setOpenRouterKeyLimits(null);
    setOpenRouterKeyLimitsError(null);
    setIsCheckingOpenRouterKeyLimits(false);
    return () => openRouterLimitsRequestRef.current?.abort();
  }, [formData.apiType, formData.apiBaseUrl, formData.apiKey]);

  const inspectLocalCliHost = useCallback(
    async (forceRefresh = false) => {
      setIsCheckingLocalCliHost(true);
      try {
        await ensureLocalCliHostObservation(forceRefresh);
      } finally {
        setIsCheckingLocalCliHost(false);
      }
    },
    [ensureLocalCliHostObservation],
  );

  useEffect(() => {
    if (localCliHostObservation) {
      setIsCheckingLocalCliHost(false);
      return;
    }
    void inspectLocalCliHost(false);
  }, [inspectLocalCliHost, localCliHostObservation]);

  const handleOpenRouterOAuth = async () => {
    if (!isNativeDesktopHost() || !onSaveConnection || isConnectingOpenRouter) return;

    setIsConnectingOpenRouter(true);
    setOpenRouterOAuthStatus(null);
    const previousKey = formData.apiKey;
    try {
      const connected = await connectOpenRouterOAuth();
      const nextSettings: AISettings = {
        ...formData,
        runtime: "api",
        apiType: "openai-compatible",
        apiBaseUrl: "https://openrouter.ai/api",
        apiKey: connected.apiKey,
        authMode: "apiKey",
        model: "",
        modelSelectionMode: "automatic",
      };

      const storage = await saveActiveApiSecret(connected.apiKey);
      if (storage !== "secure") {
        await saveActiveApiSecret(previousKey).catch(() => undefined);
        throw new Error("Не удалось сохранить ключ OpenRouter в Связке ключей macOS.");
      }

      let saved = false;
      try {
        saved = onSaveConnection(nextSettings);
      } catch (error) {
        await saveActiveApiSecret(previousKey).catch(() => undefined);
        throw error;
      }
      if (!saved) {
        await saveActiveApiSecret(previousKey).catch(() => undefined);
        throw new Error("NOVA не приняла параметры OpenRouter. Проверь настройки подключения.");
      }

      setFormData(nextSettings);
      setModels([]);
      setFetchFailed(true);
      setFetchError(null);
      clearModelCache();
      setConnectionSaveStatus("OpenRouter подключён. Ключ сохранён и проверен в Связке ключей macOS.");
      setOpenRouterOAuthStatus("Вход выполнен. NOVA теперь загрузит каталог моделей и выберет подходящую автоматически.");
    } catch (error) {
      setOpenRouterOAuthStatus(
        error instanceof Error
          ? error.message
          : "Не удалось подключить OpenRouter. Попробуй ещё раз.",
      );
    } finally {
      setIsConnectingOpenRouter(false);
    }
  };

  const handleKiloOAuth = async () => {
    if (!isNativeDesktopHost() || !onSaveConnection || isConnectingKilo) return;

    setIsConnectingKilo(true);
    setKiloOAuthStatus(null);
    let previousKiloSecret: string | null = null;
    const previousActiveKey = formData.apiKey;
    let activeSecretCleared = false;
    let newKiloOAuthCreated = false;
    try {
      previousKiloSecret = await getKiloOAuthSecret();
      await connectKiloOAuth();
      newKiloOAuthCreated = true;
      // Force one fresh Keychain read and refresh if needed before accepting
      // the connection as saved in settings.
      const accessToken = await getKiloOAuthAccessToken();
      if (!accessToken.trim()) {
        throw new Error("Kilo не выдал токен для AI-запросов.");
      }

      activeSecretCleared = true;
      await saveActiveApiSecret("");

      const nextSettings: AISettings = {
        ...formData,
        runtime: "api",
        apiType: "openai-compatible",
        apiBaseUrl: "https://ai-gateway.kilo.ai/api/v1",
        apiKey: "",
        authMode: "kiloOAuth",
        model: "",
        modelSelectionMode: "automatic",
      };

      let saved = false;
      try {
        saved = onSaveConnection(nextSettings);
      } catch (error) {
        throw error;
      }
      if (!saved) {
        throw new Error("NOVA не приняла параметры Kilo. Проверь настройки подключения.");
      }

      setFormData(nextSettings);
      setModels([]);
      setFetchFailed(true);
      setFetchError(null);
      setConnectionSaveStatus("Kilo подключён. OAuth-токены сохранены и проверены в Связке ключей macOS.");
      setKiloOAuthStatus("Вход выполнен. NOVA получает временные токены автоматически и обновляет их во время длинных задач.");
      clearModelCache();
    } catch (error) {
      // Revoke only the grant created by this attempt. Never revoke the previous
      // account's token while rolling back a failed login.
      if (newKiloOAuthCreated) {
        await disconnectKiloOAuth().catch(() => undefined);
      }
      // Restore both credentials if Settings rejected the new connection.
      try {
        if (previousKiloSecret) {
          await saveKiloOAuthSecret(previousKiloSecret);
        } else {
          await deleteKiloOAuthSecret();
        }
      } catch {
        // Keep the original error visible; Keychain failure is also shown by storage status.
      }
      if (activeSecretCleared) {
        await saveActiveApiSecret(previousActiveKey).catch(() => undefined);
      }
      setKiloOAuthStatus(
        error instanceof Error
          ? error.message
          : "Не удалось подключить Kilo. Попробуй ещё раз.",
      );
    } finally {
      setIsConnectingKilo(false);
    }
  };

  const handleKiloDisconnect = async () => {
    if (!isNativeDesktopHost() || !onDisconnectConnection || isDisconnectingKilo) return;

    setIsDisconnectingKilo(true);
    setKiloOAuthStatus(null);
    try {
      const result = await disconnectKiloOAuth();
      const nextSettings: AISettings = {
        ...formData,
        apiKey: "",
        apiBaseUrl: "",
        model: "",
        authMode: "apiKey",
        modelSelectionMode: "automatic",
        apiProfiles: (formData.apiProfiles ?? []).filter(
          (profile) => profile.authMode !== "kiloOAuth",
        ),
      };
      // Persist the disconnected state after the Keychain item has been
      // removed. This path intentionally bypasses the normal connection
      // validation because an unconfigured workspace is a valid state.
      onDisconnectConnection(nextSettings);
      setFormData(nextSettings);
      setModels([]);
      setFetchFailed(true);
      setFetchError(null);
      setConnectionSaveStatus(null);
      clearModelCache();
      setKiloOAuthStatus(
        result.revoked
          ? "Kilo отключён. Разрешение отозвано, локальные токены удалены из Связки ключей."
          : "Локальные токены Kilo удалены. Сервер не подтвердил отзыв разрешения; при следующем подключении NOVA создаст новую сессию.",
      );
    } catch (error) {
      setKiloOAuthStatus(
        error instanceof Error
          ? error.message
          : "Не удалось полностью отключить Kilo. Проверь Связку ключей macOS и повтори попытку.",
      );
    } finally {
      setIsDisconnectingKilo(false);
    }
  };

  const checkOpenRouterKeyLimits = async () => {
    if (!isOpenRouterConnection || !formData.apiKey.trim() || isCheckingOpenRouterKeyLimits) return;
    openRouterLimitsRequestRef.current?.abort();
    const controller = new AbortController();
    openRouterLimitsRequestRef.current = controller;
    setIsCheckingOpenRouterKeyLimits(true);
    setOpenRouterKeyLimitsError(null);
    setOpenRouterKeyLimits(null);
    try {
      const result = await fetchOpenRouterKeyLimits(
        formData.apiType,
        formData.apiBaseUrl,
        formData.apiKey,
        controller.signal,
      );
      if (!controller.signal.aborted) setOpenRouterKeyLimits(result);
    } catch (error) {
      if (!controller.signal.aborted) {
        setOpenRouterKeyLimitsError(
          error instanceof Error ? error.message : "Не удалось получить лимиты ключа OpenRouter.",
        );
      }
    } finally {
      if (openRouterLimitsRequestRef.current === controller) {
        openRouterLimitsRequestRef.current = null;
        setIsCheckingOpenRouterKeyLimits(false);
      }
    }
  };

  const fetchModels = useCallback(async () => {
    // A changed profile or a manual refresh supersedes the previous request.
    modelRequestControllerRef.current?.abort();
    modelRequestControllerRef.current = null;

    if (!canFetchModelCatalog) {
      setModels([]);
      setFetchFailed(true);
      setFetchError(null);
      setIsLoading(false);
      setIsRefreshing(false);
      return;
    }

    if (!formData.apiBaseUrl || !canUseProviderCredentials) {
      setModels([]);
      setFetchFailed(true);
      setFetchError(null);
      setIsLoading(false);
      setIsRefreshing(false);
      clearModelCache();
      return;
    }

    const controller = new AbortController();
    modelRequestControllerRef.current = controller;
    setIsLoading(true);
    setIsRefreshing(true);
    try {
      const apiKeyForRequest = isKiloOAuthConnection
        ? await getKiloOAuthAccessToken()
        : formData.apiKey;
      if (controller.signal.aborted) return;
      const ids = await fetchModelList(
        formData.apiType,
        formData.apiBaseUrl,
        apiKeyForRequest,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setModels(ids);
      setFetchFailed(false);
      setFetchError(null);
      if ((formData.modelSelectionMode ?? "automatic") === "automatic") {
        const recommended = recommendModel(ids, formData.apiType, "coding");
        if (recommended && recommended !== formData.model) {
          setFormData({ ...formData, model: recommended });
        }
      } else if (!formData.model.trim() && ids[0]) {
        setFormData({ ...formData, model: ids[0] });
      }
      setModelCache({
        models: ids,
        apiType: formData.apiType,
        apiBaseUrl: formData.apiBaseUrl,
        apiKey: modelCacheApiKey,
      });
    } catch (error) {
      if (controller.signal.aborted) return;
      setModels([]);
      setFetchFailed(true);
      setFetchError(
        getModelFetchErrorMessage(error, t.settings.apiProfiles.modelErrors),
      );
      clearModelCache();
    } finally {
      // An older request must never clear the loading state of its successor.
      if (modelRequestControllerRef.current === controller) {
        modelRequestControllerRef.current = null;
        setIsLoading(false);
        setTimeout(() => setIsRefreshing(false), 600);
      }
    }
  }, [
    formData.apiType,
    formData.apiBaseUrl,
    formData.apiKey,
    formData.authMode,
    canUseProviderCredentials,
    isKiloOAuthConnection,
    modelCacheApiKey,
    setModelCache,
    clearModelCache,
    canFetchModelCatalog,
    formData.model,
    formData.modelSelectionMode,
    setFormData,
  ]);

  useEffect(() => {
    modelRequestControllerRef.current?.abort();
    modelRequestControllerRef.current = null;

    if (formData.runtime !== "api") {
      setIsLoading(false);
      setIsRefreshing(false);
      return;
    }
    if (!canFetchModelCatalog) {
      setModels([]);
      setFetchFailed(true);
      setFetchError(null);
      setIsLoading(false);
      setIsRefreshing(false);
      return;
    }
    if (!formData.apiBaseUrl || !canUseProviderCredentials) {
      setModels([]);
      setFetchFailed(true);
      setFetchError(null);
      setIsLoading(false);
      setIsRefreshing(false);
      return;
    }
    const cached = useSettingsStore.getState().modelCache;
    if (
      cached &&
      cached.apiType === formData.apiType &&
      cached.apiBaseUrl === formData.apiBaseUrl &&
      cached.apiKey === modelCacheApiKey
    ) {
      setModels(cached.models);
      setFetchFailed(false);
      setFetchError(null);
      if ((formData.modelSelectionMode ?? "automatic") === "automatic") {
        const recommended = recommendModel(cached.models, formData.apiType, "coding");
        if (recommended && recommended !== formData.model) {
          setFormData({ ...formData, model: recommended });
        }
      }
      setIsLoading(false);
      setIsRefreshing(false);
      return;
    }
    const timer = setTimeout(() => {
      void fetchModels();
    }, 500);
    return () => {
      clearTimeout(timer);
      modelRequestControllerRef.current?.abort();
      modelRequestControllerRef.current = null;
    };
  }, [
    formData.runtime,
    formData.apiType,
    formData.apiBaseUrl,
    formData.apiKey,
    formData.authMode,
    formData.model,
    formData.modelSelectionMode,
    canUseProviderCredentials,
    isKiloOAuthConnection,
    modelCacheApiKey,
    setFormData,
    fetchModels,
    canFetchModelCatalog,
  ]);

  const runModelTest = async () => {
    setIsTestingModel(true);
    setModelTestResult(null);
    setModelTestError(null);
    try {
      const apiKeyForRequest = isKiloOAuthConnection
        ? await getKiloOAuthAccessToken()
        : formData.apiKey;
      const result = await testModelConnection(
        formData.apiType, formData.apiBaseUrl, apiKeyForRequest, formData.model,
      );
      setModelTestResult(result);
      persistModelTestRecord({
        apiType: formData.apiType,
        apiBaseUrl: formData.apiBaseUrl.replace(/\/+$/, ""),
        model: formData.model.trim(),
        success: true,
        checkedAt: Date.now(),
      });
    } catch (error) {
      persistModelTestRecord({
        apiType: formData.apiType,
        apiBaseUrl: formData.apiBaseUrl.replace(/\/+$/, ""),
        model: formData.model.trim(),
        success: false,
        checkedAt: Date.now(),
      });
      setModelTestError(
        error instanceof Error && error.message === "The model returned an empty response."
          ? "Модель ответила пустым результатом."
          : getModelFetchErrorMessage(error, t.settings.apiProfiles.modelErrors),
      );
    } finally {
      setIsTestingModel(false);
    }
  };

  const selectedProvider = API_PROVIDER_PRESETS.find((preset) => {
    if (preset.id === "cloudflare-workers-ai") {
      return formData.apiType === preset.apiType &&
        isCloudflareWorkersAIBaseUrl(formData.apiBaseUrl);
    }
    return preset.apiType === formData.apiType &&
      preset.baseUrl.replace(/\/+$/, "") === formData.apiBaseUrl.replace(/\/+$/, "");
  });
  const selectedProviderId = selectedProvider?.id ?? "custom";
  const isLocalProvider = selectedProvider?.category === "local";
  const showCustomApiDetails = !selectedProvider;
  const modelSelectionMode = formData.modelSelectionMode ?? "automatic";
  const cloudflareAccountIdReady =
    selectedProviderId !== "cloudflare-workers-ai" ||
    Boolean(getCloudflareWorkersAIAccountId(formData.apiBaseUrl));

  useEffect(() => {
    if (selectedProviderId === "cloudflare-workers-ai") {
      setCloudflareAccountIdInput(getCloudflareWorkersAIAccountId(formData.apiBaseUrl) ?? "");
    } else {
      setCloudflareAccountIdInput("");
    }
  }, [selectedProviderId, formData.apiBaseUrl]);

  const handleConnectAndVerify = async () => {
    if (!onSaveConnection || isSavingConnection || isKiloOAuthConnection) return;
    setIsSavingConnection(true);
    setConnectionSaveStatus(null);
    setModelTestResult(null);
    setModelTestError(null);

    try {
      if (!cloudflareAccountIdReady) {
        throw new Error("Укажи 32-значный Account ID Cloudflare перед подключением.");
      }

      const apiKeyForRequest = formData.apiKey.trim();
      let discoveredModels = models;
      let catalogueError: unknown = null;

      if (supportsModelCatalog(formData.apiType, formData.apiBaseUrl)) {
        try {
          discoveredModels = await fetchModelList(
            formData.apiType,
            formData.apiBaseUrl,
            apiKeyForRequest,
          );
          setModels(discoveredModels);
          setFetchFailed(discoveredModels.length === 0);
          setFetchError(null);
        } catch (error) {
          catalogueError = error;
          if (!formData.model.trim()) throw error;
        }
      }

      const selectedModel = modelSelectionMode === "manual"
        ? formData.model.trim()
        : recommendModel(discoveredModels, formData.apiType, "coding") ??
          formData.model.trim() ??
          discoveredModels[0] ??
          selectedProvider?.defaultModel ??
          "";

      if (!selectedModel) {
        if (catalogueError) throw catalogueError;
        throw new Error("NOVA не нашла доступную модель. Проверь ключ или введи идентификатор модели в расширенных настройках.");
      }

      // A tiny real generation request is the final connection check.
      const testResult = await testModelConnection(
        formData.apiType,
        formData.apiBaseUrl,
        apiKeyForRequest,
        selectedModel,
      );

      const nextSettings: AISettings = {
        ...formData,
        model: selectedModel,
        apiProfiles: upsertApiConnectionProfile(formData.apiProfiles ?? [], {
          ...formData,
          model: selectedModel,
        }),
      };
      const storage = formData.apiKey.trim()
        ? await saveActiveApiSecret(formData.apiKey)
        : null;
      const saved = onSaveConnection(nextSettings);
      if (!saved) {
        throw new Error("Ключ проверен, но NOVA не приняла настройки подключения.");
      }

      setFormData(nextSettings);
      setModels(discoveredModels);
      setModelTestResult(testResult);
      setModelTestError(null);
      persistModelTestRecord({
        apiType: nextSettings.apiType,
        apiBaseUrl: nextSettings.apiBaseUrl.replace(/\/+$/, ""),
        model: selectedModel,
        success: true,
        checkedAt: Date.now(),
      });
      setConnectionSaveStatus(
        storage === "secure"
          ? `Подключение работает: ${selectedModel} ответила. Ключ сохранён в Связке ключей macOS.`
          : storage === "browser"
            ? `Подключение работает: ${selectedModel} ответила. Ключ сохранён в локальном профиле браузера.`
            : `Подключение работает: ${selectedModel} ответила.`,
      );
    } catch (error) {
      const message = getModelFetchErrorMessage(
        error,
        t.settings.apiProfiles.modelErrors,
      );
      setModelTestError(message);
      setConnectionSaveStatus(`Подключение не подтверждено: ${message}`);
    } finally {
      setIsSavingConnection(false);
    }
  };

  const handleProviderChange = (id: string) => {
    clearModelTestRecord();
    setConnectionSaveStatus(null);
    setModelTestResult(null);
    setModelTestError(null);
    const activeConnectionConfigured =
      formData.runtime === "api" &&
      Boolean(formData.apiBaseUrl.trim()) &&
      Boolean(
        formData.apiKey.trim() ||
        isApiKeyOptional(formData.apiType, formData.apiBaseUrl) ||
        formData.authMode === "kiloOAuth"
      );
    const preservedProfiles = activeConnectionConfigured
      ? upsertApiConnectionProfile(formData.apiProfiles ?? [], formData)
      : (formData.apiProfiles ?? []);
    if (id === "custom") {
      setFormData({
        ...formData,
        apiProfiles: preservedProfiles,
        runtime: "api",
        apiType: "openai-compatible",
        apiBaseUrl: "",
        apiKey: "",
        authMode: "apiKey",
        model: "",
        modelSelectionMode: "automatic",
      });
      setModels([]);
      setFetchFailed(true);
      setFetchError(null);
      clearModelCache();
      return;
    }
    const preset = API_PROVIDER_PRESETS.find((item) => item.id === id);
    if (!preset) return;
    setFormData({
      ...formData,
      apiProfiles: preservedProfiles,
      runtime: "api",
      apiType: preset.apiType,
      apiBaseUrl: preset.baseUrl,
      // Never send one provider's secret to a different provider.
      apiKey: "",
      authMode: "apiKey",
      model: preset.defaultModel ?? "",
      modelSelectionMode: "automatic",
    });
    setModels([]);
    setFetchFailed(true);
    setFetchError(null);
    clearModelCache();
  };

  const handleApiTypeChange = (v: string) => {
    clearModelTestRecord();
    const apiType = v as ApiType;
    const activeConnectionConfigured =
      formData.runtime === "api" &&
      Boolean(formData.apiBaseUrl.trim()) &&
      Boolean(
        formData.apiKey.trim() ||
        isApiKeyOptional(formData.apiType, formData.apiBaseUrl) ||
        formData.authMode === "kiloOAuth"
      );
    const preservedProfiles = activeConnectionConfigured
      ? upsertApiConnectionProfile(formData.apiProfiles ?? [], formData)
      : (formData.apiProfiles ?? []);
    setFormData({
      ...formData,
      apiProfiles: preservedProfiles,
      apiType,
      apiBaseUrl: DEFAULT_BASE_URLS[apiType],
      authMode: "apiKey",
      model: defaultModelForApiType(apiType),
    });
    setModels([]);
    setFetchFailed(true);
    setFetchError(null);
    clearModelCache();
  };

  const showDropdown = models.length > 0 && !fetchFailed;
  const displayModels =
    showDropdown && formData.model && !models.includes(formData.model)
      ? [formData.model, ...models]
      : models;
  const localAgentCapability = isCheckingLocalCliHost
    ? "loading"
    : (localCliHostObservation?.status ?? "loading");
  const localAgentsSupported = localAgentCapability === "supported";
  const showRuntimeSettings =
    formData.runtime === "localCli" ||
    localAgentsSupported ||
    (isLocalAgentHost() && localAgentCapability !== "unsupported");
  const showCapabilityNotice =
    localAgentCapability === "loading" ||
    localAgentCapability === "error" ||
    (localAgentCapability === "unsupported" && formData.runtime === "localCli");

  return (
    <>
      {showRuntimeSettings ? (
        <div className="nova-runtime-choice">
          <Label>{t.settings.runtime.label}</Label>
          <CapsuleGroup
            label={t.settings.runtime.label}
            value={formData.runtime}
            onChange={(value) => setFormData({ ...formData, runtime: value as AISettings["runtime"] })}
            disabled={runtimeChangeLocked}
            options={[
              { value: "api", label: t.settings.runtime.api },
              ...(localAgentsSupported || formData.runtime === "localCli"
                ? [{ value: "localCli", label: t.settings.runtime.localCli }]
                : []),
            ]}
          />
          <p className="text-xs text-muted-foreground">
            {runtimeChangeLocked ? t.settings.runtime.stopFirst : t.settings.runtime.hint}
          </p>
          {showCapabilityNotice ? (
            <div className="flex items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-xs text-muted-foreground" role={localAgentCapability === "error" ? "alert" : "status"}>
              <span>
                {localAgentCapability === "loading" ? t.settings.localCli.scanning :
                  localAgentCapability === "unsupported" ? t.settings.localCli.desktopOnly : t.settings.localCli.unavailable}
              </span>
              {localAgentCapability !== "loading" ? (
                <Button type="button" size="sm" variant="ghost" className="h-7 shrink-0 px-2 text-xs" onClick={() => void inspectLocalCliHost(true)}>
                  <RefreshCw size={13} aria-hidden="true" /> {t.settings.localCli.rescan}
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {formData.runtime === "localCli" ? (
        localAgentsSupported ? (
          <LocalAgentSettings value={formData.localAgent} onChange={(localAgent) => setFormData({ ...formData, localAgent })} supported runtimeChangeLocked={runtimeChangeLocked} />
        ) : null
      ) : (
        <div className="nova-provider-setup">
          <div className="space-y-2">
            <Label htmlFor="apiProvider">Провайдер</Label>
            <Select value={selectedProviderId} onValueChange={handleProviderChange}>
              <SelectTrigger id="apiProvider" className="w-full">
                <SelectValue placeholder="Выбери провайдера" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectLabel>Популярные</SelectLabel>
                  {API_PROVIDER_PRESETS.filter((preset) => PRIMARY_PROVIDER_IDS.has(preset.id)).map((preset) => (
                    <SelectItem key={preset.id} value={preset.id}>{preset.label}</SelectItem>
                  ))}
                </SelectGroup>
                <SelectSeparator />
                <SelectGroup>
                  <SelectLabel>Другие провайдеры</SelectLabel>
                  {API_PROVIDER_PRESETS.filter((preset) => preset.category === "cloud" && !PRIMARY_PROVIDER_IDS.has(preset.id)).map((preset) => (
                    <SelectItem key={preset.id} value={preset.id}>{preset.label}</SelectItem>
                  ))}
                </SelectGroup>
                <SelectSeparator />
                <SelectGroup>
                  <SelectLabel>Локальные модели · без API-ключа</SelectLabel>
                  {API_PROVIDER_PRESETS.filter((preset) => preset.category === "local").map((preset) => (
                    <SelectItem key={preset.id} value={preset.id}>{preset.label}</SelectItem>
                  ))}
                </SelectGroup>
                <SelectSeparator />
                <SelectGroup>
                  <SelectLabel>Своё подключение</SelectLabel>
                  <SelectItem value="custom">Другой API</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
            {selectedProvider?.category === "local" ? (
              <p className="nova-provider-hint">Локальная модель остаётся на этом компьютере. Ключ не нужен. NOVA проверит Ollama или LM Studio и загрузит их список моделей.</p>
            ) : selectedProvider ? (
              <p className="nova-provider-hint">NOVA подключится к выбранному провайдеру и получит список доступных именно ему моделей.</p>
            ) : (
              <p className="nova-provider-hint">Выбери облачного провайдера или локальный сервер. NOVA сама настроит формат подключения.</p>
            )}
            {selectedProvider?.hint ? (
              <p className="nova-provider-hint">{selectedProvider.hint}</p>
            ) : null}
            {selectedProviderId === "cloudflare-workers-ai" ? (
              <div className="space-y-2">
                <Label htmlFor="cloudflareAccountId">Cloudflare Account ID</Label>
                <Input
                  id="cloudflareAccountId"
                  value={cloudflareAccountIdInput}
                  aria-invalid={Boolean(cloudflareAccountIdInput) && !/^[a-f0-9]{32}$/i.test(cloudflareAccountIdInput)}
                  onChange={(event) => {
                    const value = event.target.value.trim();
                    setCloudflareAccountIdInput(value);
                    setFormData({
                      ...formData,
                      apiBaseUrl: buildCloudflareWorkersAIBaseUrl(value),
                    });
                    clearModelTestRecord();
                    setConnectionSaveStatus(null);
                  }}
                  placeholder="32 hexadecimal characters"
                  maxLength={32}
                />
                <p className="nova-provider-hint">Account ID находится в Cloudflare Dashboard → Workers & Pages → Overview. NOVA использует его только в адресе API; токен остаётся в защищённом хранилище.</p>
              </div>
            ) : null}
            {selectedProvider?.apiKeyUrl && !isLocalProvider ? (
              <a
                className="nova-provider-link"
                href={selectedProvider.apiKeyUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                Получить API-ключ {selectedProvider.label} ↗
              </a>
            ) : null}
            {selectedProvider?.setupUrl && isLocalProvider ? (
              <a
                className="nova-provider-link"
                href={selectedProvider.setupUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                Скачать {selectedProvider.label} ↗
              </a>
            ) : null}
            {selectedProvider?.modelLibraryUrl && isLocalProvider ? (
              <a
                className="nova-provider-link"
                href={selectedProvider.modelLibraryUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                Каталог моделей {selectedProvider.label} ↗
              </a>
            ) : null}
          </div>

          {!isLocalProvider && !isKiloOAuthConnection ? (
            <div className="nova-manual-key-details space-y-2">
              <Label htmlFor="apiKey">Ключ API</Label>
              <Input
                id="apiKey"
                type="password"
                value={formData.apiKey}
                aria-invalid={Boolean(errors.apiKey)}
                aria-describedby={errors.apiKey ? "apiKey-error" : "apiKey-hint"}
                onChange={(event) => {
                  clearModelTestRecord();
                  setConnectionSaveStatus(null);
                  setModelTestResult(null);
                  setModelTestError(null);
                  setOpenRouterKeyLimits(null);
                  setOpenRouterKeyLimitsError(null);
                  setFormData({ ...formData, apiKey: event.target.value, authMode: "apiKey" });
                }}
                placeholder="Вставь API-ключ сюда"
              />
              <p id="apiKey-hint" className="nova-provider-hint">
                {secretStorageStatus === "secure"
                  ? "Ключ хранится в защищённой Связке ключей macOS."
                  : secretStorageStatus === "browser"
                    ? "В браузере ключ хранится в localStorage без шифрования и доступен JavaScript страницы. Для рабочих ключей рекомендуем настольную NOVA: она использует Связку ключей macOS."
                    : secretStorageStatus === "unavailable"
                      ? "Системная Связка ключей недоступна. Ключ остаётся только в памяти и не сохраняется в настройках; после перезапуска может потребоваться подключить провайдера заново. Восстанови доступ к Keychain."
                      : "После проверки NOVA сохранит ключ в доступном защищённом хранилище."}
                {" "}Не отправляй ключ в чат.
              </p>
              {errors.apiKey && <p id="apiKey-error" role="alert" className="text-xs text-destructive">{errors.apiKey}</p>}
            </div>
          ) : null}

          {selectedProviderId === "kilo" ? (
            <div className="nova-provider-hint space-y-2" data-testid="kilo-oauth">
              <div className="font-medium">Подключить Kilo без API-ключа</div>
              <p>
                Войди в Kilo в браузере и подтверди доступ только к выполнению AI-запросов.
                NOVA не получает пароль и хранит обновляемые токены в Связке ключей macOS.
              </p>
              {isNativeDesktopHost() ? (
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void handleKiloOAuth()}
                    disabled={isConnectingKilo || isDisconnectingKilo || !onSaveConnection}
                  >
                    {isConnectingKilo ? "Подключаю Kilo…" : isKiloOAuthConnection ? "Переподключить Kilo" : "Войти через Kilo"}
                  </Button>
                  {isKiloOAuthConnection ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => void handleKiloDisconnect()}
                      disabled={isDisconnectingKilo || isConnectingKilo || !onDisconnectConnection}
                    >
                      {isDisconnectingKilo ? "Отключаю…" : "Отключить Kilo"}
                    </Button>
                  ) : null}
                </div>
              ) : (
                <p>
                  Автоматический вход доступен в настольной NOVA. В браузерной версии
                  OAuth отключён: токены не будут сохраняться в браузерном хранилище.
                </p>
              )}
              {kiloOAuthStatus ? (
                <p role="status" className="nova-provider-feedback">{kiloOAuthStatus}</p>
              ) : null}
            </div>
          ) : null}

          {selectedProviderId === "openrouter" ? (
            <div className="nova-provider-hint space-y-2" data-testid="openrouter-oauth">
              <div className="font-medium">Подключить OpenRouter без копирования ключа</div>
              <p>
                Войди в OpenRouter в открывшемся браузере. NOVA не получает твой пароль.
                Запросы оплачиваются с твоего баланса OpenRouter.
              </p>
              {isNativeDesktopHost() ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void handleOpenRouterOAuth()}
                  disabled={isConnectingOpenRouter || !onSaveConnection}
                >
                  {isConnectingOpenRouter ? "Подключаю OpenRouter…" : "Войти через OpenRouter"}
                </Button>
              ) : (
                <p>
                  Автоматический вход доступен в настольной NOVA: выданный ключ будет
                  сохранён в Связке ключей macOS. В браузерной версии эта функция
                  отключена, чтобы не хранить секрет в браузерном хранилище.
                </p>
              )}
              {openRouterOAuthStatus ? (
                <p role="status" className="nova-provider-feedback">{openRouterOAuthStatus}</p>
              ) : null}
            </div>
          ) : null}

          <div className="nova-model-mode-section">
            <div className="nova-model-mode-heading">
              <div>
                <Label>Выбор модели</Label>
                <p className="nova-provider-hint">В автоматическом режиме NOVA сравнивает модели всех подключённых и сохранённых профилей и выбирает одну под текущую задачу. Сам запрос отправляется только выбранному провайдеру. При отказе провайдера повторный запуск выберет другое доступное подключение; ручной режим не переключается сам.</p>
              </div>
              <CapsuleGroup
                label="Режим выбора модели"
                value={modelSelectionMode}
                onChange={(value) => {
                  setConnectionSaveStatus(null);
                  setFormData({ ...formData, modelSelectionMode: value as AISettings["modelSelectionMode"] });
                }}
                options={[
                  { value: "automatic", label: "Автоматически" },
                  { value: "manual", label: "Вручную" },
                ]}
              />
            </div>

            {modelSelectionMode === "automatic" ? (
              <div className="nova-auto-model-card">
                <div>
                  <span className="nova-auto-model-caption">БАЗОВАЯ МОДЕЛЬ · АВТОВЫБОР ПОД ЗАДАЧУ</span>
                  <strong>{isLoading ? "Подбираю модель…" : formData.model || (selectedProvider?.defaultModel ?? "Ожидаю каталог провайдера")}</strong>
                  <small>
                    {isLoading ? "Получаю доступные модели" :
                      formData.model ? "Модель подбирается под задачу среди подключённых провайдеров" :
                      !selectedProvider ? "Сначала выбери провайдера" :
                      !canFetchModelCatalog ? "У провайдера нет публичного каталога. Укажи модель вручную." :
                      "Модель появится автоматически после подключения"}
                  </small>
                </div>
                {isLoading ? <RefreshCw className="animate-spin" size={16} /> : <Sparkles size={17} />}
              </div>
            ) : (
              <div className="space-y-2">
                <Label htmlFor="model">Модель</Label>
                {showDropdown ? (
                  <Select
                    value={formData.model}
                    onValueChange={(value) => {
                      clearModelTestRecord();
                      setConnectionSaveStatus(null);
                      setModelTestResult(null);
                      setModelTestError(null);
                      setFormData({ ...formData, model: value, modelSelectionMode: "manual" });
                    }}
                  >
                    <SelectTrigger id="model" className="w-full"><SelectValue placeholder="Выбери модель из списка" /></SelectTrigger>
                    <SelectContent>
                      {displayModels.map((model) => <SelectItem key={model} value={model}>{model}</SelectItem>)}
                    </SelectContent>
                  </Select>
                ) : (
                  <Input
                    id="model"
                    value={formData.model}
                    onChange={(event) => {
                      clearModelTestRecord();
                      setConnectionSaveStatus(null);
                      setModelTestResult(null);
                      setModelTestError(null);
                      setFormData({ ...formData, model: event.target.value, modelSelectionMode: "manual" });
                    }}
                    placeholder="Идентификатор модели"
                  />
                )}
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              {isOpenRouterConnection && !isKiloOAuthConnection ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void checkOpenRouterKeyLimits()}
                  disabled={!formData.apiKey.trim() || isCheckingOpenRouterKeyLimits}
                >
                  {isCheckingOpenRouterKeyLimits ? "Проверяю лимит…" : "Проверить расход и лимит"}
                </Button>
              ) : null}
              <Button type="button" variant="outline" size="sm" onClick={() => void fetchModels()} disabled={isLoading || !canFetchModelCatalog || !formData.apiBaseUrl.trim() || !canUseProviderCredentials}>
                <RefreshCw size={14} className={cn("mr-2", isRefreshing && "animate-spin")} />
                {isLoading ? "Обновляю список…" : "Обновить модели"}
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={() => void runModelTest()} disabled={isTestingModel || !formData.apiBaseUrl.trim() || !formData.model.trim() || !canUseProviderCredentials}>
                <FlaskConical size={14} className={cn("mr-2", isTestingModel && "animate-pulse")} />
                {isTestingModel ? "Проверяю…" : "Проверить модель"}
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => void handleConnectAndVerify()}
                disabled={
                  isSavingConnection ||
                  !onSaveConnection ||
                  isKiloOAuthConnection ||
                  !formData.apiBaseUrl.trim() ||
                  !cloudflareAccountIdReady ||
                  (!formData.apiKey.trim() && !isApiKeyOptional(formData.apiType, formData.apiBaseUrl))
                }
              >
                <Key size={14} className="mr-2" />
                {isSavingConnection ? "Проверяю ключ и модель…" : "Подключить и проверить"}
              </Button>
            </div>

            {openRouterKeyLimitsError && (
              <p role="alert" className="text-xs text-destructive break-words">
                Не удалось получить лимиты OpenRouter: {openRouterKeyLimitsError}
              </p>
            )}
            {openRouterKeyLimits && (
              <div role="status" className="nova-provider-feedback space-y-1">
                {typeof openRouterKeyLimits.usage === "number" ? (
                  <p>Расход по этому ключу за всё время: {formatOpenRouterUsd(openRouterKeyLimits.usage)}.</p>
                ) : null}
                {typeof openRouterKeyLimits.usageDaily === "number" ? (
                  <p>Сегодня (UTC): {formatOpenRouterUsd(openRouterKeyLimits.usageDaily)}.</p>
                ) : null}
                {typeof openRouterKeyLimits.usageWeekly === "number" ? (
                  <p>Эта неделя (UTC, с понедельника): {formatOpenRouterUsd(openRouterKeyLimits.usageWeekly)}.</p>
                ) : null}
                {typeof openRouterKeyLimits.usageMonthly === "number" ? (
                  <p>Этот месяц (UTC): {formatOpenRouterUsd(openRouterKeyLimits.usageMonthly)}.</p>
                ) : null}
                {typeof openRouterKeyLimits.limit === "number" ? (
                  <p>
                    Лимит ключа: {formatOpenRouterUsd(openRouterKeyLimits.limit)}
                    {openRouterKeyLimits.limitRemaining !== undefined && openRouterKeyLimits.limitRemaining !== null
                      ? `; осталось ${formatOpenRouterUsd(openRouterKeyLimits.limitRemaining)}`
                      : ""}.
                    {typeof openRouterKeyLimits.limitReset === "string"
                      ? ` Период: ${formatOpenRouterResetPeriod(openRouterKeyLimits.limitReset)}.`
                      : openRouterKeyLimits.limitReset === null
                        ? " Период: без сброса."
                        : ""}
                  </p>
                ) : openRouterKeyLimits.limit === null ? (
                  <p>Для ключа не задан лимит расходов. Это не означает, что баланс всего аккаунта не ограничен.</p>
                ) : null}
                {typeof openRouterKeyLimits.effectiveBudget?.remainingUsd === "number" ? (
                  <p>
                    Остаток действующего бюджета: {formatOpenRouterUsd(openRouterKeyLimits.effectiveBudget.remainingUsd)}.
                    {openRouterKeyLimits.effectiveBudget.resetsAt
                      ? ` Сброс: ${new Date(openRouterKeyLimits.effectiveBudget.resetsAt).toLocaleString("ru-RU")}.`
                      : ""}
                  </p>
                ) : null}
                {typeof openRouterFreeRemaining === "number" ? (
                  <p>
                    Бесплатные модели сегодня (UTC): осталось {openRouterFreeRemaining}
                    {typeof openRouterFreeRequests?.limit === "number"
                      ? ` из ${openRouterFreeRequests.limit}`
                      : ""} запросов.
                  </p>
                ) : null}
                <p className="text-xs">
                  Это лимиты и расход API-ключа, а не баланс аккаунта. Управление ключом:{" "}
                  <a href="https://openrouter.ai/settings/keys" target="_blank" rel="noopener noreferrer" className="underline">
                    OpenRouter
                  </a>.
                </p>
              </div>
            )}
            {connectionSaveStatus && <p role="status" className="nova-provider-feedback">{connectionSaveStatus}</p>}
            {fetchError && (
              <p role="alert" className="text-xs text-destructive break-words">
                {isLocalProvider ? "Локальный сервер не отвечает. Запусти Ollama или LM Studio и повтори подключение." : `${t.settings.connectionFailed}: ${fetchError}`}
              </p>
            )}
            {!fetchFailed && models.length > 0 && (
              <p role="status" className="nova-provider-feedback">Найдено моделей: {models.length}. {modelSelectionMode === "automatic" ? "NOVA выбрала наиболее подходящую." : "Можно выбрать вручную."}</p>
            )}
            {modelTestResult && <p role="status" className="nova-model-test-result"><CheckCircle2 size={14} /> Модель ответила: «{modelTestResult}»</p>}
            {modelTestError && <p role="alert" className="nova-model-test-error">{modelTestError}</p>}
          </div>

          <details className="nova-advanced-api-settings">
            <summary>Другой API и расширенные настройки</summary>
            <div className="nova-advanced-api-settings-content">
              {showCustomApiDetails ? (
                <>
                  <div className="space-y-2">
                    <Label htmlFor="apiType">Формат API</Label>
                    <Select value={formData.apiType} onValueChange={handleApiTypeChange}>
                      <SelectTrigger id="apiType" className="w-full"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="openai-compatible">OpenAI Compatible</SelectItem>
                        <SelectItem value="openai">OpenAI Responses</SelectItem>
                        <SelectItem value="anthropic">Anthropic Messages</SelectItem>
                        <SelectItem value="google">Google Gemini</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="apiBaseUrl">Адрес API</Label>
                    <Input
                      id="apiBaseUrl"
                      value={formData.apiBaseUrl}
                      aria-invalid={Boolean(errors.apiBaseUrl)}
                      onChange={(event) => {
                        clearModelTestRecord();
                        const apiBaseUrl = event.target.value;
                        const detectedApiType = detectApiTypeForBaseUrl(apiBaseUrl);
                        setFormData({
                          ...formData,
                          apiBaseUrl,
                          ...(detectedApiType ? { apiType: detectedApiType } : {}),
                        });
                        setModelTestResult(null);
                        setModelTestError(null);
                      }}
                      placeholder={DEFAULT_BASE_URLS[formData.apiType]}
                    />
                    {errors.apiBaseUrl && <p role="alert" className="text-xs text-destructive">{errors.apiBaseUrl}</p>}
                    <p className="text-xs text-muted-foreground break-all">{resolveBaseURL(formData.apiBaseUrl || DEFAULT_BASE_URLS[formData.apiType], formData.apiType) + API_ENDPOINTS[formData.apiType]}</p>
                  </div>
                </>
              ) : (
                <p className="nova-provider-hint">
                  Адрес и формат для {selectedProvider?.label} уже настроены NOVA автоматически. Здесь ничего вводить не нужно. Чтобы указать собственный адрес, выбери «Другой API».
                </p>
              )}
            </div>
          </details>

          <details className="nova-saved-connections">
            <summary>Сохранённые подключения</summary>
            <div className="nova-saved-connections-content">
              <div className="space-y-2">
                <Label htmlFor="apiProfile">{t.settings.apiProfiles.savedConnections}</Label>
                <div className="flex gap-2">
                  <Select value={selectedProfileId} onValueChange={(id) => {
                    clearModelTestRecord();
                    const profile = apiProfiles.find((item) => item.id === id);
                    if (!profile) return;
                    setSelectedProfileId(id);
                    setProfileName(profile.name);
                    setFormData({
                      ...formData,
                      runtime: "api",
                      apiType: profile.apiType,
                      apiBaseUrl: profile.apiBaseUrl,
                      model: profile.model,
                      apiKey: profile.apiKey ?? "",
                      authMode: profile.authMode ?? "apiKey",
                      // Loading a connection should not silently disable NOVA's
                      // automatic model routing; preserve an explicit manual choice.
                      modelSelectionMode: formData.modelSelectionMode ?? "automatic",
                    });
                    setModels([]);
                    setFetchFailed(true);
                    clearModelCache();
                  }}>
                    <SelectTrigger id="apiProfile" className="w-full"><SelectValue placeholder="Выбери сохранённое подключение" /></SelectTrigger>
                    <SelectContent>
                      {apiProfiles.map((profile) => <SelectItem key={profile.id} value={profile.id}>{profile.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <Button type="button" variant="outline" disabled={!selectedProfileId} onClick={() => {
                    setFormData({ ...formData, apiProfiles: apiProfiles.filter((item) => item.id !== selectedProfileId) });
                    setSelectedProfileId("");
                    setProfileName("");
                  }}>Удалить</Button>
                </div>
                <div className="flex gap-2">
                  <Input value={profileName} onChange={(event) => setProfileName(event.target.value)} placeholder="Название подключения" aria-label="Название подключения" />
                  <Button type="button" variant="secondary" disabled={!profileName.trim() || !formData.apiBaseUrl.trim()} onClick={() => {
                    const profile = {
                      id: selectedProfileId || (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`),
                      name: profileName.trim(),
                      apiType: formData.apiType,
                      apiBaseUrl: formData.apiBaseUrl,
                      model: formData.model,
                      apiKey: formData.apiKey,
                      authMode: formData.authMode ?? "apiKey",
                    };
                    setFormData({
                      ...formData,
                      apiProfiles: selectedProfileId
                        ? apiProfiles.map((item) => item.id === selectedProfileId ? profile : item)
                        : [...apiProfiles, profile],
                    });
                    setSelectedProfileId(profile.id);
                    setProfileName("");
                  }}>Сохранить профиль</Button>
                </div>
                <p className="text-xs text-muted-foreground">{secretStorageHint}</p>
              </div>
            </div>
          </details>
        </div>
      )}
    </>
  );
}
