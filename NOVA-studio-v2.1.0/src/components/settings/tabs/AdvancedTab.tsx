import { useEffect, useState } from "react";
import {
  Braces,
  ImageDown,
  Key,
  ScanSearch,
  LockKeyhole,
  Shield,
  ShieldAlert,
  ShieldCheck,
  TerminalSquare,
  History,
  Info,
} from "lucide-react";
import type { PermissionProfile, SystemSettings } from "../../../store/settings";
import {
  clearProxyLog,
  getProxyLog,
  isTauri,
  type ProxyLogEntry,
} from "../../../lib/infra/proxy";
import { getMcpPlatformCapabilities } from "../../../lib/mcp/tauri-host";
import {
  IMAGE_COMPRESSION_MAX_QUALITY,
  IMAGE_COMPRESSION_MIN_QUALITY,
} from "../../../store/settings/system";
import { Button } from "@/components/ui/button";
import { CapsuleGroup } from "@/components/ui/capsule-group";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useT } from "../../../i18n";
import { useApiSecretStorageStatusStore } from "../../../lib/secure-storage";
import {
  getPermissionActivity,
  subscribePermissionActivity,
} from "../../../lib/security/activity-log";
import { PermissionActivityDialog } from "../../chat/PermissionActivityDialog";

interface PermissionProfileLabels {
  label: string;
  task: string;
  readOnly: string;
  trustedWork: string;
  taskHint: string;
  readOnlyHint: string;
  trustedWorkHint: string;
  stopFirst: string;
}

export interface ImageCompressionQualityMessages {
  required: string;
  invalid: string;
  outOfRange: string;
}

export function validateImageCompressionQualityDraft(
  value: string,
  messages: ImageCompressionQualityMessages,
): string | undefined {
  if (!value.trim()) return messages.required;
  const quality = Number(value);
  if (!Number.isFinite(quality)) return messages.invalid;
  if (
    quality < IMAGE_COMPRESSION_MIN_QUALITY ||
    quality > IMAGE_COMPRESSION_MAX_QUALITY
  ) {
    return messages.outOfRange;
  }
  return undefined;
}

export interface AdvancedTabProps {
  form: SystemSettings;
  setForm: (value: SystemSettings) => void;
  customSystemPromptError?: string;
  runtimeChangeLocked?: boolean;
  permissionProfileLabels?: Partial<PermissionProfileLabels>;
  imageCompressionQualityDraft?: string;
  onImageCompressionQualityDraftChange?: (value: string) => void;
}

const CUSTOM_SYSTEM_PROMPT_ID = "custom-system-prompt";
const PERMISSION_PROFILE_HINT_ID = "permission-profile-hint";
const DEFAULT_PERMISSION_PROFILE_LABELS: PermissionProfileLabels = {
  label: "Permission profile",
  task: "By task",
  readOnly: "Read only",
  trustedWork: "Work mode",
  taskHint: "NOVA follows the wording of each request: inspection stays read-only; requested changes can edit the project.",
  readOnlyHint: "Blocks project file changes, command execution, and package installation for every task.",
  trustedWorkHint: "Keeps task-based read-only behavior, but skips extra prompts for destructive project-file operations. Other safety checks remain active.",
  stopFirst: "Stop the current task before changing the permission profile.",
};

export function AdvancedTab({
  form,
  setForm,
  customSystemPromptError,
  runtimeChangeLocked = false,
  permissionProfileLabels,
  imageCompressionQualityDraft,
  onImageCompressionQualityDraftChange,
}: AdvancedTabProps) {
  const t = useT();
  const keyStorageStatus = useApiSecretStorageStatusStore((state) => state.status);
  const keyStorage = keyStorageStatus === "secure"
    ? { title: "Защищённое хранилище macOS", detail: "Ключи API сохраняются через системное хранилище.", tone: "safe" as const }
    : keyStorageStatus === "browser"
      ? { title: "Локальный профиль браузера", detail: "Ключи хранятся в профиле этого браузера. Не используй общий или публичный профиль.", tone: "neutral" as const }
      : keyStorageStatus === "unavailable"
        ? { title: "Защищённое хранилище недоступно", detail: "Не удалось подтвердить доступ к системному хранилищу ключей.", tone: "warning" as const }
        : { title: "Проверка хранилища", detail: "NOVA проверяет доступность хранилища ключей.", tone: "neutral" as const };
  const profileSummary = form.permissionProfile === "read_only"
    ? "Только чтение"
    : form.permissionProfile === "trusted_work"
      ? "Доверенная работа"
      : "По запросу";
  const profileLabels = {
    ...DEFAULT_PERMISSION_PROFILE_LABELS,
    ...permissionProfileLabels,
  };
  const permissionProfileHint = runtimeChangeLocked
    ? profileLabels.stopFirst
    : form.permissionProfile === "read_only"
      ? profileLabels.readOnlyHint
      : form.permissionProfile === "trusted_work"
        ? profileLabels.trustedWorkHint
        : profileLabels.taskHint;
  const [proxyLog, setProxyLog] = useState<ProxyLogEntry[]>(() =>
    getProxyLog(),
  );
  const [supportsSkillScripts, setSupportsSkillScripts] = useState(false);
  const [permissionJournalOpen, setPermissionJournalOpen] = useState(false);
  const [permissionActivityCount, setPermissionActivityCount] = useState(() =>
    getPermissionActivity().length,
  );
  const [
    localImageCompressionQualityDraft,
    setLocalImageCompressionQualityDraft,
  ] = useState(() => String(form.imageCompressionQuality));

  const qualityDraft =
    imageCompressionQualityDraft ?? localImageCompressionQualityDraft;
  const setQualityDraft =
    onImageCompressionQualityDraftChange ??
    setLocalImageCompressionQualityDraft;
  const imageCompressionQualityError = validateImageCompressionQualityDraft(
    qualityDraft,
    t.settings.imageCompression,
  );

  useEffect(() => {
    if (imageCompressionQualityDraft === undefined) {
      setLocalImageCompressionQualityDraft(
        String(form.imageCompressionQuality),
      );
    }
  }, [form.imageCompressionQuality, imageCompressionQualityDraft]);

  useEffect(() => {
    let active = true;
    void getMcpPlatformCapabilities().then((capabilities) => {
      if (active) setSupportsSkillScripts(capabilities.skillScripts);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const refresh = () => setPermissionActivityCount(getPermissionActivity().length);
    refresh();
    return subscribePermissionActivity(refresh);
  }, []);

  return (
    <>
      <section className="nova-security-overview">
        <div className="nova-security-overview-heading">
          <div className="nova-security-icon"><ShieldCheck size={18} /></div>
          <div>
            <h3>Защита рабочего пространства</h3>
            <p>Права NOVA и место хранения секретов для подключённых сервисов.</p>
          </div>
        </div>
        <div className="nova-security-grid">
          <article className={`nova-security-status is-${keyStorage.tone}`}>
            <div className="nova-security-status-title"><Key size={14} /> Хранение ключей</div>
            <strong>{keyStorage.title}</strong>
            <p>{keyStorage.detail}</p>
          </article>
          <article className="nova-security-status">
            <div className="nova-security-status-title"><LockKeyhole size={14} /> Текущие разрешения</div>
            <strong>{profileSummary}</strong>
            <p>{form.permissionProfile === "read_only"
              ? "NOVA может просматривать проект, но не должна менять его файлы."
              : form.permissionProfile === "trusted_work"
                ? "NOVA может редактировать файлы проекта в рамках задачи."
                : "NOVA запрашивает разрешение на чувствительные действия."}</p>
          </article>
        </div>
      </section>

      <section className="nova-security-permissions">
        <div className="nova-security-section-heading">
          <h3>Что NOVA может делать</h3>
          <p>Режим доступа действует на действия в проекте. Системные и необратимые операции по-прежнему требуют отдельного разрешения.</p>
        </div>
              <div className="space-y-2">
        <Label>
          <ShieldAlert size={16} className="inline mr-1" />
          {profileLabels.label}
        </Label>
        <CapsuleGroup
          label={
            runtimeChangeLocked
              ? `${profileLabels.label}. ${profileLabels.stopFirst}`
              : profileLabels.label
          }
          value={form.permissionProfile}
          onChange={(value) => {
            const permissionProfile = value as PermissionProfile;
            setForm({
              ...form,
              permissionProfile,
              permissionBrokerBypassEnabled:
                permissionProfile === "trusted_work",
            });
          }}
          disabled={runtimeChangeLocked}
          options={[
            { value: "task", label: profileLabels.task },
            { value: "read_only", label: profileLabels.readOnly },
            { value: "trusted_work", label: profileLabels.trustedWork },
          ]}
        />
        <p
          id={PERMISSION_PROFILE_HINT_ID}
          className="text-xs text-muted-foreground"
          role="note"
        >
          {permissionProfileHint}
        </p>
      </div>
      </section>

      <section className="nova-security-facts">
        <div className="nova-security-facts-grid">
          <article>
            <h4>{t.permissionActivity.coveredTitle}</h4>
            <p>{t.permissionActivity.coveredDescription}</p>
          </article>
          <article>
            <h4>{t.permissionActivity.grantsTitle}</h4>
            <p>{t.permissionActivity.grantsDescription}</p>
          </article>
        </div>
        <div className="nova-security-boundary">
          <Info size={15} />
          <p><strong>{t.permissionActivity.boundaryTitle}</strong> {t.permissionActivity.boundaryDescription}</p>
        </div>
        <div className="nova-security-journal">
          <div>
            <h4><History size={15} /> {t.permissionActivity.title}</h4>
            <p>{t.permissionActivity.recordsDescription}</p>
            <span>{t.permissionActivity.recordsCount.replace("{count}", String(permissionActivityCount))}</span>
          </div>
          <Button type="button" variant="outline" onClick={() => setPermissionJournalOpen(true)}>
            {t.permissionActivity.open}
          </Button>
        </div>
      </section>

      <PermissionActivityDialog
        open={permissionJournalOpen}
        conversationId=""
        onClose={() => setPermissionJournalOpen(false)}
      />

      <details className="nova-security-advanced">
        <summary>Дополнительные настройки и журналы</summary>
        <div className="nova-security-advanced-content">
          <div className="space-y-2">
        <Label htmlFor={CUSTOM_SYSTEM_PROMPT_ID}>
          <Braces size={16} className="inline mr-1" />
          {t.settings.customSystemPrompt.label}
        </Label>
        <Textarea
          id={CUSTOM_SYSTEM_PROMPT_ID}
          value={form.customSystemPrompt}
          rows={3}
          className="field-sizing-fixed min-h-0 resize-none font-mono text-xs leading-relaxed focus-visible:border-input"
          placeholder={t.settings.customSystemPrompt.placeholder}
          aria-invalid={customSystemPromptError ? "true" : undefined}
          aria-describedby={
            customSystemPromptError
              ? `${CUSTOM_SYSTEM_PROMPT_ID}-error`
              : undefined
          }
          onChange={(event) =>
            setForm({ ...form, customSystemPrompt: event.target.value })
          }
        />
        {customSystemPromptError && (
          <p
            id={`${CUSTOM_SYSTEM_PROMPT_ID}-error`}
            className="text-xs text-destructive"
            role="alert"
          >
            {customSystemPromptError}
          </p>
        )}
      </div>

      <div className="space-y-2">
        <Label>
          <ImageDown size={16} className="inline mr-1" aria-hidden="true" />
          {t.settings.imageCompression.label}
        </Label>
        <CapsuleGroup
          label={t.settings.imageCompression.label}
          value={form.imageCompressionEnabled ? "on" : "off"}
          onChange={(value) =>
            setForm({ ...form, imageCompressionEnabled: value === "on" })
          }
          options={[
            { value: "on", label: t.settings.imageCompression.on },
            { value: "off", label: t.settings.imageCompression.off },
          ]}
        />
        <p className="text-xs text-muted-foreground">
          {t.settings.imageCompression.hint}
        </p>
        <div className="space-y-1.5">
          <Label htmlFor="image-compression-quality" className="text-xs">
            {t.settings.imageCompression.quality}
          </Label>
          <Input
            id="image-compression-quality"
            type="number"
            min={IMAGE_COMPRESSION_MIN_QUALITY}
            max={IMAGE_COMPRESSION_MAX_QUALITY}
            step="0.01"
            value={qualityDraft}
            disabled={!form.imageCompressionEnabled}
            aria-invalid={imageCompressionQualityError ? "true" : undefined}
            aria-describedby={`image-compression-quality-hint${
              imageCompressionQualityError
                ? " image-compression-quality-error"
                : ""
            }`}
            onChange={(event) => {
              const value = event.target.value;
              setQualityDraft(value);
              const error = validateImageCompressionQualityDraft(
                value,
                t.settings.imageCompression,
              );
              if (!error) {
                setForm({
                  ...form,
                  imageCompressionQuality: Number(value),
                });
              }
            }}
          />
          <p
            id="image-compression-quality-hint"
            className="text-xs text-muted-foreground"
          >
            {t.settings.imageCompression.qualityHint}
          </p>
          {imageCompressionQualityError && (
            <p
              id="image-compression-quality-error"
              className="text-xs text-destructive"
              role="alert"
            >
              {imageCompressionQualityError}
            </p>
          )}
        </div>
      </div>

      <div className="space-y-2">
        <Label>
          <ScanSearch size={16} className="inline mr-1" />
          {t.settings.autoQa.label}
        </Label>
        <CapsuleGroup
          label={t.settings.autoQa.label}
          value={form.autoQaEnabled ? "on" : "off"}
          onChange={(value) =>
            setForm({ ...form, autoQaEnabled: value === "on" })
          }
          options={[
            { value: "on", label: t.settings.autoQa.on },
            { value: "off", label: t.settings.autoQa.off },
          ]}
        />
        <p className="text-xs text-muted-foreground">
          {t.settings.autoQa.hint}
        </p>
      </div>

      {supportsSkillScripts && (
        <div className="space-y-2">
          <Label>
            <TerminalSquare size={16} className="inline mr-1" />
            {t.settings.skillScripts.label}
          </Label>
          <CapsuleGroup
            label={t.settings.skillScripts.label}
            value={form.developerSkillScriptsEnabled ? "on" : "off"}
            onChange={(value) =>
              setForm({
                ...form,
                developerSkillScriptsEnabled: value === "on",
              })
            }
            options={[
              { value: "on", label: t.settings.skillScripts.on },
              { value: "off", label: t.settings.skillScripts.off },
            ]}
          />
          <p className="text-xs text-destructive">
            {t.settings.skillScripts.hint}
          </p>
        </div>
      )}
          {isTauri() && (
        <div className="space-y-2">
          <Label>
            <Shield size={16} className="inline mr-1" />
            {t.settings.reverseProxy.label}
          </Label>
          <CapsuleGroup
            label={t.settings.reverseProxy.label}
            value={form.reverseProxy ? "on" : "off"}
            onChange={(v) => {
              const enabled = v === "on";
              setForm({ ...form, reverseProxy: enabled });
            }}
            options={[
              { value: "on", label: t.settings.reverseProxy.on },
              { value: "off", label: t.settings.reverseProxy.off },
            ]}
          />
          <p className="text-xs text-muted-foreground">
            {t.settings.reverseProxy.hint}
          </p>
          <div className="space-y-1.5">
            <Label className="text-xs">
              {t.settings.reverseProxy.allowedHosts}
            </Label>
            <Input
              value={form.reverseProxyAllowedHosts}
              onChange={(e) => {
                const value = e.target.value;
                setForm({ ...form, reverseProxyAllowedHosts: value });
              }}
              placeholder="https://api.openai.com, http://localhost:11434"
              className="h-8 text-xs"
            />
            <p className="text-xs text-muted-foreground">
              {t.settings.reverseProxy.allowedHostsHint}
            </p>
          </div>
          <div className="rounded-md border border-border bg-muted/30 p-2 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium">
                {t.settings.reverseProxy.recentRequests}
              </p>
              <div className="flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  onClick={() => setProxyLog(getProxyLog())}
                >
                  {t.settings.reverseProxy.refreshLog}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  onClick={() => {
                    clearProxyLog();
                    setProxyLog([]);
                  }}
                >
                  {t.settings.reverseProxy.clearLog}
                </Button>
              </div>
            </div>
            {proxyLog.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                {t.settings.reverseProxy.emptyLog}
              </p>
            ) : (
              <div className="space-y-1 max-h-28 overflow-y-auto">
                {proxyLog
                  .slice(-5)
                  .reverse()
                  .map((entry) => (
                    <div
                      key={`${entry.timestamp}-${entry.kind}-${entry.host}-${entry.path}`}
                      className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-[11px]"
                    >
                      <span className="font-mono text-muted-foreground">
                        {entry.method}
                      </span>
                      <span
                        className="truncate"
                        title={`${entry.host}${entry.path}`}
                      >
                        {entry.host}
                        {entry.path}
                      </span>
                      <span className="font-mono text-muted-foreground">
                        {entry.kind}
                      </span>
                      <span className="text-muted-foreground">
                        {new Date(entry.timestamp).toLocaleTimeString()}
                      </span>
                    </div>
                  ))}
              </div>
            )}
          </div>
        </div>
      )}
        </div>
      </details>
    </>
  );
}
