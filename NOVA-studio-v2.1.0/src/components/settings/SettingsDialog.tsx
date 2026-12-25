import {
  useState, useEffect, useMemo, useRef, useCallback, type ReactNode,
} from "react";
import type {
  AISettings, WebSearchSettings, AssetSearchSettings, SystemSettings,
} from "../../store/settings";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useT } from "../../i18n";
import { useSettingsStore } from "../../store/settings";
import { ModelTab } from "./tabs/ModelTab";
import { SearchServicesTab } from "./tabs/SearchServicesTab";
import { SystemTab } from "./tabs/SystemTab";
import { StorageTab } from "./tabs/StorageTab";
import { DiagnosticsTab } from "./tabs/DiagnosticsTab";
import { AdvancedTab, validateImageCompressionQualityDraft } from "./tabs/AdvancedTab";
import { CUSTOM_SYSTEM_PROMPT_MAX_CHARS } from "../../lib/ai/custom-system-prompt";
import { isApiKeyOptional } from "../../lib/ai/provider-config";
import { isNativeDesktopHost } from "../../lib/secure-storage";

interface SettingsDialogProps {
  isOpen: boolean;
  onClose: () => void;
  settings: AISettings;
  onSave: (settings: AISettings) => void;
  webSearchSettings: WebSearchSettings;
  onSaveWebSearch: (settings: WebSearchSettings) => void;
  assetSearchSettings: AssetSearchSettings;
  onSaveAssetSearch: (settings: AssetSearchSettings) => void;
  systemSettings: SystemSettings;
  onSaveSystem: (settings: SystemSettings) => void;
  sessionStartedAt?: number;
  runtimeChangeLocked?: boolean;
}

export type ModelFieldErrors = Partial<Record<"apiKey" | "apiBaseUrl" | "model", string>>;

export function validateAISettingsDraft(
  settings: AISettings,
  messages: {
    apiKeyRequired: string;
    apiBaseUrlRequired: string;
    apiBaseUrlInvalid: string;
    modelRequired: string;
    modelInvalid: string;
  },
): ModelFieldErrors {
  const errors: ModelFieldErrors = {};
  if (settings.runtime === "localCli") return errors;
  const isKiloOAuthConnection =
    settings.authMode === "kiloOAuth" &&
    settings.apiType === "openai-compatible" &&
    settings.apiBaseUrl.replace(/\/+$/, "") === "https://ai-gateway.kilo.ai/api/v1";
  if (
    !settings.apiKey.trim() &&
    !isApiKeyOptional(settings.apiType, settings.apiBaseUrl) &&
    !(isKiloOAuthConnection && isNativeDesktopHost())
  ) {
    errors.apiKey = messages.apiKeyRequired;
  }
  const rawUrl = settings.apiBaseUrl.trim();
  if (!rawUrl) errors.apiBaseUrl = messages.apiBaseUrlRequired;
  else if (rawUrl.includes("YOUR_ACCOUNT_ID")) errors.apiBaseUrl = messages.apiBaseUrlInvalid;
  else {
    try {
      const parsed = new URL(rawUrl);
      if (!/^https?:$/.test(parsed.protocol) || parsed.username.length > 0 ||
        parsed.password.length > 0 || parsed.hash.length > 0) {
        errors.apiBaseUrl = messages.apiBaseUrlInvalid;
      }
    } catch {
      errors.apiBaseUrl = messages.apiBaseUrlInvalid;
    }
  }
  const model = settings.model.trim();
  if (!model) errors.model = messages.modelRequired;
  else if (model.length > 160 || /[\u0000-\u001f\u007f]/.test(model)) errors.model = messages.modelInvalid;
  return errors;
}

function areAISettingsEqual(left: AISettings, right: AISettings): boolean {
  if (
    left.runtime !== right.runtime || left.apiType !== right.apiType ||
    left.apiKey !== right.apiKey || left.apiBaseUrl !== right.apiBaseUrl ||
    left.authMode !== right.authMode ||
    left.model !== right.model || left.modelSelectionMode !== right.modelSelectionMode ||
    left.localAgent.provider !== right.localAgent.provider
  ) return false;
  type Provider = keyof AISettings["localAgent"]["preferences"];
  const providers = new Set<Provider>([
    ...(Object.keys(left.localAgent.preferences) as Provider[]),
    ...(Object.keys(right.localAgent.preferences) as Provider[]),
  ]);
  return [...providers].every((provider) => {
    const a = left.localAgent.preferences[provider];
    const b = right.localAgent.preferences[provider];
    return a?.model === b?.model && a?.effort === b?.effort;
  });
}

export function SettingsDialog({
  isOpen, onClose, settings, onSave, webSearchSettings, onSaveWebSearch,
  assetSearchSettings, onSaveAssetSearch, systemSettings, onSaveSystem,
  sessionStartedAt,
  runtimeChangeLocked = false,
}: SettingsDialogProps) {
  const t = useT();
  const openerRef = useRef<HTMLElement | null>(null);
  if (isOpen && openerRef.current === null && typeof document !== "undefined") {
    const activeElement = document.activeElement;
    if (activeElement instanceof HTMLElement && activeElement !== document.body) openerRef.current = activeElement;
  }
  const restoreOpenerFocus = useCallback(() => {
    if (typeof document === "undefined") return;
    const opener = openerRef.current;
    if (opener?.isConnected) { opener.focus({ preventScroll: true }); return; }
    const fallback = document.querySelector<HTMLElement>('[data-settings-focus-fallback="true"]');
    if (fallback?.isConnected) { fallback.focus({ preventScroll: true }); return; }
    document.body.focus({ preventScroll: true });
  }, []);
  const handleCloseAutoFocus = useCallback((event: Event) => {
    event.preventDefault();
    restoreOpenerFocus();
  }, [restoreOpenerFocus]);
  const settingsMountedRef = useRef(false);
  useEffect(() => {
    if (!isOpen) return;
    settingsMountedRef.current = true;
    return () => {
      settingsMountedRef.current = false;
      queueMicrotask(() => {
        if (settingsMountedRef.current) return;
        restoreOpenerFocus();
        openerRef.current = null;
      });
    };
  }, [isOpen, restoreOpenerFocus]);

  const [formData, setFormData] = useState<AISettings>(settings);
  const [webSearchForm, setWebSearchForm] = useState<WebSearchSettings>(webSearchSettings);
  const [assetSearchForm, setAssetSearchForm] = useState<AssetSearchSettings>(assetSearchSettings);
  const [systemForm, setSystemForm] = useState<SystemSettings>(systemSettings);
  const [imageCompressionQualityDraft, setImageCompressionQualityDraft] =
    useState(() => String(systemSettings.imageCompressionQuality));
  const [showValidation, setShowValidation] = useState(false);
  const [activeTab, setActiveTab] = useState("model");
  const focusModelFieldRef = useRef<keyof ModelFieldErrors | null>(null);
  const localCliObservation = useSettingsStore(
    (state) => state.localCliObservationCache.providers[formData.localAgent.provider],
  );
  const modelCache = useSettingsStore((state) => state.modelCache);
  const fallbackSessionStartedAt = useRef(Date.now()).current;
  const configuredModelCount = useMemo(() => {
    if (formData.runtime === "localCli") {
      return formData.localAgent.preferences[formData.localAgent.provider].model.trim() ? 1 : 0;
    }
    const identities = new Set<string>();
    const addModel = (apiType: string, apiBaseUrl: string, model: string) => {
      if (apiBaseUrl.trim() && model.trim()) identities.add(`${apiType}|${apiBaseUrl.replace(/\/+$/, "")}|${model.trim()}`);
    };
    addModel(formData.apiType, formData.apiBaseUrl, formData.model);
    for (const profile of formData.apiProfiles ?? []) {
      addModel(profile.apiType, profile.apiBaseUrl, profile.model);
    }
    return identities.size;
  }, [formData]);
  const modelCacheApiKey =
    formData.authMode === "kiloOAuth" &&
    formData.apiBaseUrl.replace(/\/+$/, "") === "https://ai-gateway.kilo.ai/api/v1"
      ? "oauth:kilo"
      : formData.apiKey;
  const availableModelCount =
    modelCache &&
    modelCache.apiType === formData.apiType &&
    modelCache.apiBaseUrl.replace(/\/+$/, "") === formData.apiBaseUrl.replace(/\/+$/, "") &&
    modelCache.apiKey === modelCacheApiKey
      ? modelCache.models.length
      : null;
  const localNativeSearchAvailable = formData.runtime === "localCli" &&
    localCliObservation?.status !== "unavailable" &&
    localCliObservation?.capabilities.nativeSearch === true;
  const modelErrors = useMemo(
    () => validateAISettingsDraft(formData, t.settings.validation),
    [formData, t.settings.validation],
  );
  const modelDraftChanged = useMemo(() => !areAISettingsEqual(formData, settings), [formData, settings]);
  const modelErrorsForSave = modelDraftChanged ? modelErrors : {};
  const customSystemPromptError =
    systemForm.customSystemPrompt.length > CUSTOM_SYSTEM_PROMPT_MAX_CHARS
      ? t.settings.customSystemPrompt.tooLong : undefined;
  const imageCompressionQualityError = useMemo(
    () => validateImageCompressionQualityDraft(imageCompressionQualityDraft, t.settings.imageCompression),
    [imageCompressionQualityDraft, t.settings.imageCompression],
  );

  useEffect(() => {
    if (!isOpen) return;
    setFormData(settings);
    setWebSearchForm(webSearchSettings);
    setAssetSearchForm(assetSearchSettings);
    setSystemForm(systemSettings);
    setImageCompressionQualityDraft(String(systemSettings.imageCompressionQuality));
    setShowValidation(false);
    setActiveTab("model");
    focusModelFieldRef.current = null;
  }, [isOpen, settings, webSearchSettings, assetSearchSettings, systemSettings]);

  useEffect(() => {
    if (!showValidation || activeTab !== "model") return;
    const field = focusModelFieldRef.current;
    if (!field || !modelErrorsForSave[field]) return;
    const timer = window.setTimeout(() => {
      const element = document.getElementById(field);
      if (!(element instanceof HTMLElement)) return;
      element.focus({ preventScroll: true });
      element.scrollIntoView?.({ block: "center" });
      focusModelFieldRef.current = null;
    });
    return () => window.clearTimeout(timer);
  }, [activeTab, modelErrorsForSave, showValidation]);

  const handleSaveConnection = (draft: AISettings): boolean => {
    const connectionDraft = { ...draft, model: draft.model.trim() || "__automatic_model_pending__" };
    const validation = validateAISettingsDraft(connectionDraft, t.settings.validation);
    const { model: _modelError, ...connectionErrors } = validation;
    if (Object.keys(connectionErrors).length > 0) {
      setShowValidation(true);
      focusModelFieldRef.current = (["apiKey", "apiBaseUrl"] as const)
        .find((field) => connectionErrors[field]) ?? null;
      return false;
    }
    onSave(draft);
    return true;
  };

  const handleSave = () => {
    setShowValidation(true);
    const modelErrorKeys = Object.keys(modelErrorsForSave) as Array<keyof ModelFieldErrors>;
    if (modelErrorKeys.length > 0) {
      focusModelFieldRef.current = (["apiKey", "apiBaseUrl", "model"] as const)
        .find((field) => modelErrorsForSave[field]) ?? null;
      setActiveTab("model");
      return;
    }
    if (customSystemPromptError || imageCompressionQualityError) {
      setActiveTab("advanced");
      return;
    }
    const apiProfilesChanged =
      JSON.stringify(formData.apiProfiles ?? []) !== JSON.stringify(settings.apiProfiles ?? []);
    if (modelDraftChanged || apiProfilesChanged) onSave(formData);
    onSaveWebSearch(webSearchForm);
    onSaveAssetSearch(assetSearchForm);
    onSaveSystem(runtimeChangeLocked ? {
      ...systemForm,
      permissionBrokerBypassEnabled: systemSettings.permissionBrokerBypassEnabled,
      permissionProfile: systemSettings.permissionProfile,
    } : systemForm);
    onClose();
  };

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent
        className="nova-settings-dialog flex h-[min(820px,92dvh)] max-h-[92dvh] w-[min(1080px,96vw)] max-w-[96vw] flex-col gap-0 overflow-hidden rounded-[22px] border p-0 shadow-2xl"
        onCloseAutoFocus={handleCloseAutoFocus}
      >
        <DialogHeader className="nova-settings-header">
          <div><DialogTitle>Настройки</DialogTitle><p>Подключения, данные и параметры NOVA.</p></div>
        </DialogHeader>
        <Tabs value={activeTab} onValueChange={setActiveTab} className="nova-settings-layout">
          <div className="nova-settings-side">
            <span className="nova-settings-nav-label">ПОДКЛЮЧЕНИЯ</span>
            <TabsList className="nova-settings-nav" aria-label="Подключения">
              <TabsTrigger value="model" aria-label={t.settings.tabs.model} className="nova-settings-tab"><ZapIcon /><span><strong>Модели</strong><small>Провайдеры и API</small></span></TabsTrigger>
              <TabsTrigger value="search" aria-label="Поиск" className="nova-settings-tab"><GlobeSettingsIcon /><span><strong>Поиск</strong><small>Интернет и ресурсы</small></span></TabsTrigger>
            </TabsList>
            <span className="nova-settings-nav-label">СИСТЕМА</span>
            <TabsList className="nova-settings-nav" aria-label="Система">
              <TabsTrigger value="storage" aria-label={t.settings.tabs.storage} className="nova-settings-tab"><DatabaseIcon /><span><strong>Данные</strong><small>Хранилище и память</small></span></TabsTrigger>
              <TabsTrigger value="diagnostics" aria-label="Диагностика" className="nova-settings-tab"><ActivityIcon /><span><strong>Диагностика</strong><small>Состояние среды</small></span></TabsTrigger>
              <TabsTrigger value="advanced" aria-label={t.settings.tabs.advanced} className="nova-settings-tab"><ShieldIcon /><span><strong>Безопасность</strong><small>Разрешения и параметры</small></span></TabsTrigger>
            </TabsList>
          </div>
          <div className="nova-settings-panel">
            <SettingsTabContent value="model">
              <div className="nova-settings-section-intro"><span>01 / ПОДКЛЮЧЕНИЯ</span><h2>Модели</h2><p>Управляй AI-провайдерами и инструментами поиска. Секреты остаются в защищённом хранилище, когда оно доступно.</p></div>
              <ModelTab
                formData={formData}
                setFormData={setFormData}
                errors={showValidation ? modelErrorsForSave : {}}
                runtimeChangeLocked={runtimeChangeLocked}
                onSaveConnection={handleSaveConnection}
                onDisconnectConnection={(nextSettings) => onSave(nextSettings)}
              />
            </SettingsTabContent>
            <SettingsTabContent value="search">
              <div className="nova-settings-section-intro"><span>02 / ПОДКЛЮЧЕНИЯ</span><h2>Поиск</h2><p>Источники поиска в интернете и каталоги ресурсов.</p></div>
              <SearchServicesTab webSearchForm={webSearchForm} setWebSearchForm={setWebSearchForm} assetSearchForm={assetSearchForm} setAssetSearchForm={setAssetSearchForm} apiType={formData.apiType} runtime={formData.runtime} localNativeSearchAvailable={localNativeSearchAvailable} />
            </SettingsTabContent>
            <SettingsTabContent value="storage">
              <div className="nova-settings-section-intro"><span>03 / СИСТЕМА</span><h2>Данные</h2><p>Хранилище и сохранность рабочих материалов.</p></div>
              <StorageTab runtimeChangeLocked={runtimeChangeLocked} />
            </SettingsTabContent>
            <SettingsTabContent value="diagnostics">
              <div className="nova-settings-section-intro"><span>04 / СИСТЕМА</span><h2>Диагностика</h2><p>Состояние подключений и локальной среды.</p></div>
              <DiagnosticsTab
                apiConfigured={formData.runtime === "localCli" || Boolean(
                  formData.apiBaseUrl && formData.model &&
                  (formData.apiKey.trim() || isApiKeyOptional(formData.apiType, formData.apiBaseUrl) ||
                    (formData.authMode === "kiloOAuth" && isNativeDesktopHost()))
                )}
                sessionStartedAt={sessionStartedAt ?? fallbackSessionStartedAt}
                apiType={formData.apiType}
                apiBaseUrl={formData.apiBaseUrl}
                model={formData.model}
                modelCount={configuredModelCount}
                availableModelCount={availableModelCount}
                localRuntime={formData.runtime === "localCli"}
                localProvider={formData.localAgent.provider}
              />
            </SettingsTabContent>
            <SettingsTabContent value="advanced">
              <div className="nova-settings-section-intro"><span>05 / СИСТЕМА</span><h2>Безопасность</h2><p>Разрешения и ограничения доступа.</p></div>

              <AdvancedTab form={systemForm} setForm={setSystemForm} customSystemPromptError={customSystemPromptError} runtimeChangeLocked={runtimeChangeLocked} permissionProfileLabels={t.settings.permissionProfile} imageCompressionQualityDraft={imageCompressionQualityDraft} onImageCompressionQualityDraftChange={setImageCompressionQualityDraft} />
              <details className="nova-security-appearance">
                <summary>Язык и внешний вид</summary>
                <div className="nova-security-appearance-content">
                  <SystemTab form={systemForm} setForm={setSystemForm} />
                </div>
              </details>
            </SettingsTabContent>
          </div>
        </Tabs>
        <DialogFooter className="nova-settings-footer">
          {showValidation && (Object.keys(modelErrorsForSave).length > 0 || customSystemPromptError || imageCompressionQualityError) && (
            <p className="mr-auto text-xs text-destructive" role="alert">{t.settings.validation.summary}</p>
          )}
          <Button variant="outline" onClick={onClose}>{t.settings.cancel}</Button>
          <Button onClick={handleSave}>{t.settings.save}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SettingsTabContent({ value, children }: { value: string; children: ReactNode }) {
  return (
    <TabsContent value={value} tabIndex={-1} className="nova-settings-tab-content">
      <ScrollArea className="flex-1" contentClassName="nova-settings-tab-scroll">{children}</ScrollArea>
    </TabsContent>
  );
}

function ZapIcon() { return <span aria-hidden="true">✦</span>; }
function DatabaseIcon() { return <span aria-hidden="true">▤</span>; }
function ActivityIcon() { return <span aria-hidden="true">⌁</span>; }
function GlobeSettingsIcon() { return <span aria-hidden="true">◎</span>; }
function ShieldIcon() { return <span aria-hidden="true">◇</span>; }
