import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  Activity, CircleHelp, Clock3, Layers3, RefreshCw, ShieldAlert, Trash2,
  Thermometer,
} from "lucide-react";
import {
  isNativeDesktopHost,
  useApiSecretStorageStatusStore,
} from "../../../lib/secure-storage";
import {
  clearAppErrorLog,
  getAppErrorLog,
  startAppErrorCapture,
  subscribeAppErrorLog,
  type AppErrorEntry,
} from "../../../lib/security/app-error-log";
import type { ApiType } from "../../../lib/ai/provider-config";

const MODEL_TEST_RECORD_KEY = "nova.model-test-record.v1";

interface DiagnosticsTabProps {
  apiConfigured: boolean;
  sessionStartedAt: number;
  apiType: ApiType;
  apiBaseUrl: string;
  model: string;
  modelCount: number;
  availableModelCount: number | null;
  localRuntime: boolean;
  localProvider: string;
}

interface ModelTestRecord {
  apiType: ApiType;
  apiBaseUrl: string;
  model: string;
  success: boolean;
  checkedAt: number;
}

interface StorageEstimate {
  usage?: number;
  quota?: number;
}

interface StorageDomainEstimate {
  bytes: number;
  items: number;
  error?: string;
}

interface PlatformCapabilities {
  remoteStreaming: boolean;
  stdio: boolean;
  oauthLoopback: boolean;
  skillScripts: boolean;
  localAgents: boolean;
}

function readModelTestRecord(): ModelTestRecord | null {
  try {
    const raw = window.localStorage.getItem(MODEL_TEST_RECORD_KEY);
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object") return null;
    const record = value as Partial<ModelTestRecord>;
    if (
      typeof record.apiType !== "string" ||
      typeof record.apiBaseUrl !== "string" ||
      typeof record.model !== "string" ||
      typeof record.success !== "boolean" ||
      typeof record.checkedAt !== "number"
    ) return null;
    return record as ModelTestRecord;
  } catch {
    return null;
  }
}

function formatBytes(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return "Недоступно";
  if (value < 1024) return `${Math.round(value)} Б`;
  const units = ["КБ", "МБ", "ГБ", "ТБ"];
  let size = value / 1024;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return `${size.toFixed(1)} ${units[unit]}`;
}

function formatElapsed(milliseconds: number): string {
  const totalMinutes = Math.max(0, Math.floor(milliseconds / 60_000));
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `${days} д ${hours} ч`;
  if (hours > 0) return `${hours} ч ${minutes} мин`;
  return `${minutes} мин`;
}

function Metric({
  icon: Icon,
  label,
  value,
  detail,
  tone = "neutral",
}: {
  icon: typeof Activity;
  label: string;
  value: string;
  detail: string;
  tone?: "neutral" | "success" | "warning";
}) {
  return (
    <div className={`nova-diagnostic-metric is-${tone}`}>
      <div className="nova-diagnostic-metric-heading">
        <Icon size={15} aria-hidden="true" />
        <span>{label}</span>
      </div>
      <strong>{value}</strong>
      <small>{detail}</small>
    </div>
  );
}

function DiagnosticRow({
  label,
  value,
  detail,
}: {
  label: string;
  value: string;
  detail?: string;
}) {
  return (
    <div className="flex items-start justify-between gap-3 px-3 py-2">
      <span className="text-sm">{label}</span>
      <span className="max-w-[60%] text-right text-xs text-muted-foreground">
        <span className="block break-words">{value}</span>
        {detail && <span className="mt-0.5 block opacity-75">{detail}</span>}
      </span>
    </div>
  );
}

export function DiagnosticsTab({
  apiConfigured, sessionStartedAt, apiType, apiBaseUrl, model,
  modelCount, availableModelCount, localRuntime, localProvider,
}: DiagnosticsTabProps) {
  const storageStatus = useApiSecretStorageStatusStore((state) => state.status);
  const [estimate, setEstimate] = useState<StorageEstimate | null>(null);
  const [estimateAvailable, setEstimateAvailable] = useState<boolean | null>(null);
  const [domainEstimates, setDomainEstimates] = useState<Record<string, StorageDomainEstimate> | null>(null);
  const [checking, setChecking] = useState(false);
  const [appErrors, setAppErrors] = useState<AppErrorEntry[]>([]);
  const [platformCapabilities, setPlatformCapabilities] = useState<PlatformCapabilities | null>(null);
  const [platformCheck, setPlatformCheck] = useState<"checking" | "available" | "unavailable" | "not-applicable">("checking");
  const [now, setNow] = useState(() => Date.now());
  const [modelTestRecord, setModelTestRecord] = useState<ModelTestRecord | null>(readModelTestRecord);
  const nativeHost = isNativeDesktopHost();

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const record = readModelTestRecord();
    setModelTestRecord(
      record &&
      record.apiType === apiType &&
      record.apiBaseUrl.replace(/\/+$/, "") === apiBaseUrl.replace(/\/+$/, "") &&
      record.model === model
        ? record
        : null,
    );
  }, [apiType, apiBaseUrl, model]);

  const refresh = useCallback(async () => {
    setChecking(true);
    try {
      const domainPromise = import("../../../lib/storage/registry")
        .then(({ estimateStorageDomains }) => estimateStorageDomains())
        .then((result) => setDomainEstimates(result))
        .catch(() => setDomainEstimates(null));
      if (!navigator.storage?.estimate) {
        setEstimate(null);
        setEstimateAvailable(false);
        await domainPromise;
        return;
      }
      const result = await navigator.storage.estimate();
      setEstimate(result);
      setEstimateAvailable(true);
      await domainPromise;
    } catch {
      setEstimate(null);
      setEstimateAvailable(false);
      setDomainEstimates(null);
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  useEffect(() => {
    const stopCapture = startAppErrorCapture();
    const updateErrors = () => setAppErrors(getAppErrorLog());
    const unsubscribe = subscribeAppErrorLog(updateErrors);
    updateErrors();
    return () => { unsubscribe(); stopCapture(); };
  }, []);

  useEffect(() => {
    let active = true;
    if (!nativeHost) {
      setPlatformCheck("not-applicable");
      return () => { active = false; };
    }
    setPlatformCheck("checking");
    invoke<PlatformCapabilities>("mcp_platform_capabilities")
      .then((capabilities) => {
        if (!active) return;
        setPlatformCapabilities(capabilities);
        setPlatformCheck("available");
      })
      .catch(() => {
        if (!active) return;
        setPlatformCapabilities(null);
        setPlatformCheck("unavailable");
      });
    return () => { active = false; };
  }, [nativeHost]);

  const keyStorageLabel =
    storageStatus === "secure"
      ? "Системное хранилище доступно"
      : storageStatus === "unavailable"
        ? "Системное хранилище недоступно"
        : storageStatus === "checking"
          ? "Проверяется системное хранилище"
          : "Локальное хранилище браузера";
  const keyStorageDetail =
    storageStatus === "unavailable"
      ? "Системное хранилище ключей не подтвердило доступность"
      : storageStatus === "browser"
        ? "Ключи браузерной версии хранятся локально"
        : undefined;

  const domainRows = [
    ["Настройки", "settings"],
    ["Диалоги и файлы проектов", "conversations"],
    ["История и контрольные точки", "snapshots"],
    ["Память и шаблоны", "memories", "templates"],
    ["Вложения и ресурсы проектов", "attachments", "projectAssets"],
    ["Архивы проектов", "projectArchives"],
    ["Рабочая область и дизайн-системы", "designWorkspace", "designSystems", "designReviews"],
    ["MCP и навыки", "mcp", "skills"],
  ] as const;
  const domainTotalBytes = domainEstimates
    ? Object.values(domainEstimates).reduce((sum, item) => sum + (item.error ? 0 : item.bytes), 0)
    : null;
  const domainErrorCount = domainEstimates
    ? Object.values(domainEstimates).filter((item) => Boolean(item.error)).length
    : null;
  const browserUsage =
    estimate?.usage !== undefined && estimate?.quota !== undefined && estimate.quota > 0
      ? `${Math.min(100, (estimate.usage / estimate.quota) * 100).toFixed(1)}% квоты`
      : undefined;

  const modelStatus = localRuntime
    ? "Локальный агент выбран"
    : !apiConfigured
      ? "Не настроена"
      : modelTestRecord?.success
        ? "Ответ получен"
        : modelTestRecord
          ? "Последний тест завершился ошибкой"
          : "Не проверена";
  const modelDetail = localRuntime
    ? `Провайдер: ${localProvider}`
    : modelTestRecord
      ? `Проверка: ${new Date(modelTestRecord.checkedAt).toLocaleString("ru-RU")}`
      : "Для проверки отправь короткий тестовый запрос в разделе «Модели».";

  return (
    <div className="nova-diagnostics">
      <div className="nova-diagnostic-grid">
        <Metric
          icon={Thermometer}
          label="Температура компьютера"
          value="Нет данных"
          detail={nativeHost
            ? "Нативный датчик macOS ещё не подключён"
            : "Браузер не имеет доступа к датчикам"}
          tone="warning"
        />
        <Metric
          icon={Clock3}
          label="Время работы NOVA"
          value={formatElapsed(now - sessionStartedAt)}
          detail="С момента запуска приложения"
          tone="success"
        />
        <Metric
          icon={Layers3}
          label="Модели в подключениях"
          value={String(modelCount)}
          detail={modelCount === 1 ? "1 сохранённая модель" : "Уникальные модели в профилях"}
        />
        <Metric
          icon={Activity}
          label="Каталог провайдера"
          value={availableModelCount === null ? "Не проверен" : String(availableModelCount)}
          detail={availableModelCount === null ? "Список моделей ещё не получен" : "Моделей найдено"}
          tone={availableModelCount === null ? "neutral" : "success"}
        />
      </div>

      <div className={`nova-diagnostic-model-status ${modelTestRecord?.success ? "is-success" : modelTestRecord ? "is-error" : ""}`}>
        <span className="nova-diagnostic-status-dot" />
        <div>
          <strong>{modelStatus}</strong>
          <p>{modelDetail}</p>
        </div>
      </div>

      <details className="nova-diagnostics-details">
        <summary>Подробная диагностика</summary>
        <div className="nova-diagnostics-details-content">
          <section>
            <h3>Среда</h3>
            <div className="divide-y divide-border rounded-md border border-border">
              <DiagnosticRow
                label="Тип запуска"
                value={nativeHost ? "Настольное приложение Tauri" : "Браузерная версия"}
                detail={typeof navigator !== "undefined" ? navigator.platform : undefined}
              />
              <DiagnosticRow
                label="Сеть"
                value={typeof navigator !== "undefined" ? (navigator.onLine ? "Подключена" : "Нет соединения") : "Недоступно"}
                detail="Локальный индикатор; доступность конкретного API проверяется отдельно."
              />
              <DiagnosticRow label="Хранение ключей API" value={keyStorageLabel} detail={keyStorageDetail} />
              <DiagnosticRow
                label="Проверка Tauri"
                value={platformCheck === "checking" ? "Проверяется…" : platformCheck === "available" ? "Команда отвечает" : platformCheck === "unavailable" ? "Команда недоступна" : "Только для настольной версии"}
              />
              {([
                ["Удалённые потоки MCP", "remoteStreaming"],
                ["Локальные MCP-процессы", "stdio"],
                ["OAuth", "oauthLoopback"],
                ["Скрипты навыков", "skillScripts"],
                ["Локальные ИИ-агенты", "localAgents"],
              ] as const).map(([label, key]) => (
                <DiagnosticRow
                  key={key}
                  label={label}
                  value={platformCapabilities ? (platformCapabilities[key] ? "Поддерживается" : "Недоступно") : "Нет данных"}
                />
              ))}
            </div>
          </section>

          <section>
            <h3>Данные приложения</h3>
            <div className="divide-y divide-border rounded-md border border-border">
              <DiagnosticRow
                label="Общий объём данных"
                value={domainTotalBytes === null ? "Недоступно" : formatBytes(domainTotalBytes)}
                detail={domainErrorCount === null ? "Проверка не завершена" : domainErrorCount > 0 ? `Не оценено разделов: ${domainErrorCount}` : "Все разделы проверены"}
              />
              {domainRows.map(([label, ...ids]) => {
                const entries = ids.map((id) => domainEstimates?.[id]);
                const available = entries.filter((entry): entry is StorageDomainEstimate => Boolean(entry && !entry.error));
                const failed = entries.some((entry) => !entry || Boolean(entry.error));
                const bytes = available.reduce((sum, entry) => sum + entry.bytes, 0);
                const items = available.reduce((sum, entry) => sum + entry.items, 0);
                return (
                  <DiagnosticRow
                    key={label}
                    label={label}
                    value={domainEstimates === null ? "Недоступно" : failed ? `${formatBytes(bytes)} (частично)` : formatBytes(bytes)}
                    detail={domainEstimates === null ? undefined : `${items} элементов`}
                  />
                );
              })}
            </div>
          </section>

          <section>
            <h3>Хранилище</h3>
            <div className="divide-y divide-border rounded-md border border-border">
              <DiagnosticRow label="Использовано" value={formatBytes(estimate?.usage)} detail={browserUsage} />
              <DiagnosticRow label="Доступная квота" value={formatBytes(estimate?.quota)} />
              <DiagnosticRow
                label="Оценка браузерного хранилища"
                value={estimateAvailable === null ? "Проверка не завершена" : estimateAvailable ? "Получена" : "Недоступна"}
              />
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              Эта оценка не включает Keychain, файлы macOS, папки проектов и данные локальных моделей.
            </p>
          </section>

          <section>
            <h3>Ошибки приложения</h3>
            <div className="space-y-2 rounded-md border border-border p-3">
              <p className="text-xs text-muted-foreground">
                Событий: {appErrors.length}. Записываются тип и время ошибки; содержимое запросов, сообщения и ключи не собираются.
              </p>
              {appErrors.length === 0 ? (
                <p className="text-sm text-muted-foreground">Ошибок пока нет.</p>
              ) : (
                <div className="divide-y divide-border">
                  {appErrors.slice(-5).reverse().map((entry) => (
                    <div key={entry.id} className="flex items-start justify-between gap-3 py-2">
                      <span className="text-sm">{entry.summary}</span>
                      <span className="shrink-0 text-right text-xs text-muted-foreground">
                        {new Date(entry.at).toLocaleString()}
                      </span>
                    </div>
                  ))}
                </div>
              )}
              <button
                type="button"
                onClick={clearAppErrorLog}
                disabled={appErrors.length === 0}
                className="inline-flex h-8 items-center gap-2 rounded-md border border-input px-3 text-xs hover:bg-accent disabled:opacity-50"
              >
                <Trash2 size={13} /> Очистить журнал
              </button>
            </div>
          </section>

          {storageStatus === "unavailable" && (
            <p className="flex gap-2 text-xs text-amber-600" role="status">
              <ShieldAlert size={15} className="mt-0.5 shrink-0" />
              Системное хранилище ключей не подтвердило доступность. Проверь разрешения macOS.
            </p>
          )}
          <p className="flex gap-2 text-xs text-muted-foreground">
            <CircleHelp size={15} className="mt-0.5 shrink-0" />
            Точная температура процессора пока не считывается. NOVA не заменяет её вымышленным числом.
          </p>
        </div>
      </details>

      <button
        type="button"
        onClick={() => void refresh()}
        disabled={checking}
        className="nova-diagnostics-refresh"
      >
        <RefreshCw size={14} className={checking ? "animate-spin" : ""} />
        {checking ? "Обновляю…" : "Обновить диагностику"}
      </button>
    </div>
  );
}
