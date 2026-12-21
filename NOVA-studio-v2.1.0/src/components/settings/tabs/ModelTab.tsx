import { useState, useEffect, useCallback, useRef } from "react";
import { CheckCircle2, Key, Globe, Cpu, RefreshCw, FlaskConical } from "lucide-react";
import { useSettingsStore } from "../../../store/settings";
import type { AISettings } from "../../../store/settings";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import {
  fetchModelList,
  API_PROVIDER_PRESETS,
  defaultModelForApiType,
  DEFAULT_BASE_URLS,
  resolveBaseURL,
  isApiKeyOptional,
  supportsModelCatalog,
  detectApiTypeForBaseUrl,
  testModelConnection,
} from "@/lib/ai/provider-config";
import type { ApiType } from "@/lib/ai/provider-config";
import { useT } from "../../../i18n";
import type { ModelFieldErrors } from "../SettingsDialog";
import { CapsuleGroup } from "@/components/ui/capsule-group";
import { LocalAgentSettings } from "./LocalAgentSettings";
import { isLocalAgentHost } from "../../../lib/local-agent/tauri";
import { useApiSecretStorageStatusStore } from "../../../lib/secure-storage";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

const API_ENDPOINTS: Record<ApiType, string> = {
  "openai-compatible": "/chat/completions",
  openai: "/responses",
  anthropic: "/messages",
  google: "/models",
};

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
}

export function ModelTab({
  formData,
  setFormData,
  errors = {},
  runtimeChangeLocked = false,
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

  const canFetchModelCatalog = supportsModelCatalog(
    formData.apiType,
    formData.apiBaseUrl,
  );
  const cacheHit =
    canFetchModelCatalog &&
    modelCache &&
    modelCache.apiType === formData.apiType &&
    modelCache.apiBaseUrl === formData.apiBaseUrl &&
    modelCache.apiKey === formData.apiKey;

  const [models, setModels] = useState<string[]>(
    cacheHit ? modelCache.models : [],
  );
  const [fetchFailed, setFetchFailed] = useState(!cacheHit);
  const [isLoading, setIsLoading] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [isTestingModel, setIsTestingModel] = useState(false);
  const [modelTestResult, setModelTestResult] = useState<string | null>(null);
  const [modelTestError, setModelTestError] = useState<string | null>(null);
  const [isCheckingLocalCliHost, setIsCheckingLocalCliHost] = useState(
    !localCliHostObservation,
  );
  const modelRequestControllerRef = useRef<AbortController | null>(null);
  const [profileName, setProfileName] = useState("");
  const [selectedProfileId, setSelectedProfileId] = useState("");
  const apiProfiles = formData.apiProfiles ?? [];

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

    if (
      !formData.apiBaseUrl ||
      (!formData.apiKey.trim() && !isApiKeyOptional(formData.apiType, formData.apiBaseUrl))
    ) {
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
      const ids = await fetchModelList(
        formData.apiType,
        formData.apiBaseUrl,
        formData.apiKey,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setModels(ids);
      setFetchFailed(false);
      setFetchError(null);
      if (!formData.model.trim() && ids[0]) setFormData({ ...formData, model: ids[0] });
      setModelCache({
        models: ids,
        apiType: formData.apiType,
        apiBaseUrl: formData.apiBaseUrl,
        apiKey: formData.apiKey,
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
    setModelCache,
    clearModelCache,
    canFetchModelCatalog,
    formData.model,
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
    if (
      !formData.apiBaseUrl ||
      (!formData.apiKey.trim() && !isApiKeyOptional(formData.apiType, formData.apiBaseUrl))
    ) {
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
      cached.apiKey === formData.apiKey
    ) {
      setModels(cached.models);
      setFetchFailed(false);
      setFetchError(null);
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
    fetchModels,
    canFetchModelCatalog,
  ]);

  const runModelTest = async () => {
    setIsTestingModel(true);
    setModelTestResult(null);
    setModelTestError(null);
    try {
      const result = await testModelConnection(
        formData.apiType, formData.apiBaseUrl, formData.apiKey, formData.model,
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

  const handleApiTypeChange = (v: string) => {
    clearModelTestRecord();
    const apiType = v as ApiType;
    setFormData({
      ...formData,
      apiType,
      apiBaseUrl: DEFAULT_BASE_URLS[apiType],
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
        <div className="space-y-2">
          <Label>{t.settings.runtime.label}</Label>
          <CapsuleGroup
            label={t.settings.runtime.label}
            value={formData.runtime}
            onChange={(value) =>
              setFormData({
                ...formData,
                runtime: value as AISettings["runtime"],
              })
            }
            disabled={runtimeChangeLocked}
            options={[
              { value: "api", label: t.settings.runtime.api },
              ...(localAgentsSupported || formData.runtime === "localCli"
                ? [
                    {
                      value: "localCli",
                      label: t.settings.runtime.localCli,
                    },
                  ]
                : []),
            ]}
          />
          <p className="text-xs text-muted-foreground">
            {runtimeChangeLocked
              ? t.settings.runtime.stopFirst
              : t.settings.runtime.hint}
          </p>
          {showCapabilityNotice ? (
            <div
              className="flex items-center justify-between gap-2 rounded-md border border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground"
              role={localAgentCapability === "error" ? "alert" : "status"}
              aria-live="polite"
            >
              <span>
                {localAgentCapability === "loading"
                  ? t.settings.localCli.scanning
                  : localAgentCapability === "unsupported"
                    ? t.settings.localCli.desktopOnly
                    : t.settings.localCli.unavailable}
              </span>
              {localAgentCapability !== "loading" ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 shrink-0 px-2 text-xs"
                  onClick={() => void inspectLocalCliHost(true)}
                >
                  <RefreshCw size={13} aria-hidden="true" />
                  {t.settings.localCli.rescan}
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {formData.runtime === "localCli" ? (
        localAgentsSupported ? (
          <LocalAgentSettings
            value={formData.localAgent}
            onChange={(localAgent) => setFormData({ ...formData, localAgent })}
            supported
            runtimeChangeLocked={runtimeChangeLocked}
          />
        ) : null
      ) : (
        <>
          <details className="nova-advanced-api-settings">
            <summary>Расширенные настройки</summary>
            <div className="nova-advanced-api-settings-content">
          <div className="space-y-2">
            <Label htmlFor="apiType">
              <Cpu size={16} className="inline mr-1" />
              {t.settings.apiType?.label ?? "Тип API"}
            </Label>
            <Select
              value={formData.apiType}
              onValueChange={handleApiTypeChange}
            >
              <SelectTrigger id="apiType" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="openai-compatible">
                  {t.settings.apiType.openaiCompatible}{" "}
                  <span className="text-blue-500">/v1/chat/completions</span>
                </SelectItem>
                <SelectItem value="openai">
                  {t.settings.apiType.openai} <span className="text-indigo-500">/v1/responses</span>
                </SelectItem>
                <SelectItem value="anthropic">
                  {t.settings.apiType.anthropic} <span className="text-amber-500">/v1/messages</span>
                </SelectItem>
                <SelectItem value="google">
                  {t.settings.apiType.google} <span className="text-rose-500">/v1beta/models</span>
                </SelectItem>
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              {t.settings.apiType?.hint ?? "Выберите формат API вашего провайдера."}
            </p>
          </div>

          {formData.apiType === "openai-compatible" ? (
            <div className="space-y-2">
              <Label htmlFor="apiProviderPreset">{t.settings.apiProfiles.presetLabel}</Label>
              <Select
                value={
                  API_PROVIDER_PRESETS.find(
                    (preset) => preset.baseUrl && preset.baseUrl === formData.apiBaseUrl,
                  )?.id ?? "custom"
                }
                onValueChange={(id) => {
                  const preset = API_PROVIDER_PRESETS.find((item) => item.id === id);
                  if (preset) {
                    setFormData({ ...formData, apiBaseUrl: preset.baseUrl });
                  }
                }}
              >
                <SelectTrigger id="apiProviderPreset" className="w-full">
                  <SelectValue placeholder={t.settings.apiProfiles.selectProvider} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="custom">{t.settings.apiProfiles.customProvider}</SelectItem>
                  {API_PROVIDER_PRESETS.map((preset) => (
                    <SelectItem key={preset.id} value={preset.id}>
                      {preset.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {t.settings.apiProfiles.presetHint}
              </p>
            </div>
          ) : null}
            </div>
          </details>

          <details className="nova-saved-connections">
            <summary>Сохранённые подключения</summary>
            <div className="nova-saved-connections-content">
          <div className="space-y-2 rounded-md border border-border p-3">
            <Label htmlFor="apiProfile">{t.settings.apiProfiles.savedConnections}</Label>
            <div className="flex gap-2">
              <Select
                value={selectedProfileId}
                onValueChange={(id) => {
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
                  });
                  setModels([]);
                  setFetchFailed(true);
                  clearModelCache();
                }}
              >
                <SelectTrigger id="apiProfile" className="w-full">
                  <SelectValue placeholder={t.settings.apiProfiles.selectSaved} />
                </SelectTrigger>
                <SelectContent>
                  {apiProfiles.map((profile) => (
                    <SelectItem key={profile.id} value={profile.id}>
                      {profile.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                type="button"
                variant="outline"
                disabled={!selectedProfileId}
                onClick={() => {
                  setFormData({
                    ...formData,
                    apiProfiles: apiProfiles.filter((item) => item.id !== selectedProfileId),
                  });
                  setSelectedProfileId("");
                  setProfileName("");
                }}
              >
                {t.settings.apiProfiles.removeProfile}
              </Button>
            </div>
            <div className="flex gap-2">
              <Input
                value={profileName}
                onChange={(event) => setProfileName(event.target.value)}
                placeholder={t.settings.apiProfiles.profileNamePlaceholder}
                aria-label={t.settings.apiProfiles.profileNameLabel}
              />
              <Button
                type="button"
                variant="secondary"
                disabled={!profileName.trim() || !formData.apiBaseUrl.trim()}
                onClick={() => {
                  const profile = {
                    id:
                      selectedProfileId ||
                      (typeof crypto !== "undefined" && "randomUUID" in crypto
                        ? crypto.randomUUID()
                        : `${Date.now()}-${Math.random().toString(36).slice(2)}`),
                    name: profileName.trim(),
                    apiType: formData.apiType,
                    apiBaseUrl: formData.apiBaseUrl,
                    model: formData.model,
                    apiKey: formData.apiKey,
                  };
                  setFormData({
                    ...formData,
                    apiProfiles: selectedProfileId
                      ? apiProfiles.map((item) =>
                          item.id === selectedProfileId ? profile : item,
                        )
                      : [...apiProfiles, profile],
                  });
                  setSelectedProfileId(profile.id);
                  setProfileName("");
                }}
              >
                {t.settings.apiProfiles.saveProfile}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              {secretStorageHint}
            </p>
          </div>
            </div>
          </details>

          <div className="space-y-2">
            <Label htmlFor="apiKey">
              <Key size={16} className="inline mr-1" />
              {t.settings.apiKey.label} {isApiKeyOptional(formData.apiType, formData.apiBaseUrl) ? t.settings.apiKey.localOptionalSuffix : ""}
            </Label>
            <Input
              id="apiKey"
              type="password"
              value={formData.apiKey}
              aria-invalid={Boolean(errors.apiKey)}
              aria-describedby={errors.apiKey ? "apiKey-error" : "apiKey-hint"}
              onChange={(e) => {
                clearModelTestRecord();
                setModelTestResult(null);
                setModelTestError(null);
                setFormData({ ...formData, apiKey: e.target.value });
              }}
              placeholder="sk-..."
            />
            <p id="apiKey-hint" className="text-xs text-muted-foreground">
              {isApiKeyOptional(formData.apiType, formData.apiBaseUrl) ? t.settings.apiKey.localHint : t.settings.apiKey.hint}
            </p>
            {errors.apiKey && (
              <p
                id="apiKey-error"
                role="alert"
                className="text-xs text-destructive"
              >
                {errors.apiKey}
              </p>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="apiBaseUrl">
              <Globe size={16} className="inline mr-1" />
              {t.settings.apiBaseUrl.label}
            </Label>
            <Input
              id="apiBaseUrl"
              type="text"
              value={formData.apiBaseUrl}
              aria-invalid={Boolean(errors.apiBaseUrl)}
              aria-describedby={
                errors.apiBaseUrl ? "apiBaseUrl-error" : "apiBaseUrl-preview"
              }
              onChange={(e) => {
                clearModelTestRecord();
                const apiBaseUrl = e.target.value;
                const detectedApiType = detectApiTypeForBaseUrl(apiBaseUrl);
                setFormData({
                  ...formData,
                  apiBaseUrl,
                  ...(detectedApiType && detectedApiType !== formData.apiType
                    ? { apiType: detectedApiType, model: "" }
                    : {}),
                });
                setModelTestResult(null);
                setModelTestError(null);
              }}
              placeholder={DEFAULT_BASE_URLS[formData.apiType]}
            />
            <p
              id="apiBaseUrl-preview"
              className="text-xs text-muted-foreground break-all"
            >
              {t.settings.apiBaseUrl.preview}:{" "}
              {resolveBaseURL(
                formData.apiBaseUrl || DEFAULT_BASE_URLS[formData.apiType],
                formData.apiType,
              ) + API_ENDPOINTS[formData.apiType]}
            </p>
            {errors.apiBaseUrl && (
              <p
                id="apiBaseUrl-error"
                role="alert"
                className="text-xs text-destructive"
              >
                {errors.apiBaseUrl}
              </p>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="model">
              <Cpu size={16} className="inline mr-1" />
              {t.settings.model.label}
            </Label>
            {showDropdown ? (
              <div className="flex gap-2">
                <Select
                  value={formData.model}
                  onValueChange={(v) => {
                    clearModelTestRecord();
                    setModelTestResult(null);
                    setModelTestError(null);
                    setFormData({ ...formData, model: v });
                  }}
                >
                  <SelectTrigger
                    id="model"
                    className="w-full"
                    aria-invalid={Boolean(errors.model)}
                    aria-describedby={
                      errors.model ? "model-error" : "model-hint"
                    }
                  >
                    <SelectValue
                      placeholder={t.settings.model.selectPlaceholder}
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {displayModels.map((m) => (
                      <SelectItem key={m} value={m}>
                        {m}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="outline"
                      size="icon"
                      className="shrink-0 size-9"
                      aria-label={t.settings.refreshModels}
                      onClick={(e) => {
                        e.preventDefault();
                        fetchModels();
                      }}
                      disabled={isLoading}
                    >
                      <RefreshCw
                        size={14}
                        className={cn(isRefreshing && "animate-spin")}
                      />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{t.settings.refreshModels}</TooltipContent>
                </Tooltip>
              </div>
            ) : (
              <div className="flex gap-2">
                <Input
                  id="model"
                  type="text"
                  value={formData.model}
                  aria-invalid={Boolean(errors.model)}
                  aria-describedby={errors.model ? "model-error" : "model-hint"}
                  onChange={(e) => {
                    clearModelTestRecord();
                    setModelTestResult(null);
                    setModelTestError(null);
                    setFormData({ ...formData, model: e.target.value });
                  }}
                  placeholder={t.settings.model.hint}
                  className="flex-1"
                />
                {canFetchModelCatalog && formData.apiBaseUrl && (formData.apiKey.trim() || isApiKeyOptional(formData.apiType, formData.apiBaseUrl)) && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="outline"
                        size="icon"
                        className="shrink-0 size-9"
                        aria-label={t.settings.refreshModels}
                        onClick={(e) => {
                          e.preventDefault();
                          fetchModels();
                        }}
                        disabled={isLoading}
                      >
                        <RefreshCw
                          size={14}
                          className={cn(isRefreshing && "animate-spin")}
                        />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>{t.settings.refreshModels}</TooltipContent>
                  </Tooltip>
                )}
              </div>
            )}
            <p id="model-hint" className="text-xs text-muted-foreground">
              {t.settings.model.hint}
            </p>
            {errors.model && (
              <p
                id="model-error"
                role="alert"
                className="text-xs text-destructive"
              >
                {errors.model}
              </p>
            )}
            {!fetchFailed && models.length > 0 && (
              <p role="status" className="flex items-center gap-1.5 text-xs text-emerald-600">
                <CheckCircle2 size={14} />
                API отвечает: получен список из {models.length} моделей.
              </p>
            )}
            {fetchError && (
              <p role="status" className="text-xs text-destructive break-words">
                {t.settings.connectionFailed}: {fetchError}
              </p>
            )}
            <div className="nova-model-test-row">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-full"
                onClick={() => void runModelTest()}
                disabled={isTestingModel || !formData.apiBaseUrl.trim() || !formData.model.trim() ||
                  (!formData.apiKey.trim() && !isApiKeyOptional(formData.apiType, formData.apiBaseUrl))}
              >
                <FlaskConical size={14} className={cn("mr-2", isTestingModel && "animate-pulse")} />
                {isTestingModel ? "Отправляю тестовый запрос…" : "Проверить ответ модели"}
              </Button>
            </div>
            {modelTestResult && (
              <p role="status" className="nova-model-test-result">
                <CheckCircle2 size={14} /> Модель ответила: «{modelTestResult}»
              </p>
            )}
            {modelTestError && <p role="alert" className="nova-model-test-error">{modelTestError}</p>}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-full"
              onClick={() => void fetchModels()}
              disabled={
                isLoading ||
                !formData.apiBaseUrl.trim() ||
                (!formData.apiKey.trim() &&
                  !isApiKeyOptional(formData.apiType, formData.apiBaseUrl))
              }
            >
              <RefreshCw size={14} className={cn("mr-2", isLoading && "animate-spin")} />
              {isLoading ? "Загружаю список…" : "Обновить список моделей"}
            </Button>
            <p className="text-xs text-muted-foreground">
              Загружается каталог моделей провайдера. Проверка генерации запускается отдельной кнопкой и отправляет короткий запрос.
            </p>
          </div>
        </>
      )}
    </>
  );
}
