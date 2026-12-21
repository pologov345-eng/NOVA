import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Activity, CircleHelp, ExternalLink, RefreshCw, ShieldAlert, Trash2 } from "lucide-react";
import { Label } from "@/components/ui/label";
import { version } from "../../../../package.json";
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

interface DiagnosticsTabProps {
  apiConfigured: boolean;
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

export function DiagnosticsTab({ apiConfigured }: DiagnosticsTabProps) {
  const storageStatus = useApiSecretStorageStatusStore((state) => state.status);
  const [estimate, setEstimate] = useState<StorageEstimate | null>(null);
  const [estimateAvailable, setEstimateAvailable] = useState<boolean | null>(null);
  const [domainEstimates, setDomainEstimates] = useState<Record<string, StorageDomainEstimate> | null>(null);
  const [checking, setChecking] = useState(false);
  const [appErrors, setAppErrors] = useState<AppErrorEntry[]>([]);
  const [platformCapabilities, setPlatformCapabilities] = useState<PlatformCapabilities | null>(null);
  const [platformCheck, setPlatformCheck] = useState<"checking" | "available" | "unavailable" | "not-applicable">("checking");
  const nativeHost = isNativeDesktopHost();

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

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const stopCapture = startAppErrorCapture();
    const updateErrors = () => setAppErrors(getAppErrorLog());
    const unsubscribe = subscribeAppErrorLog(updateErrors);
    updateErrors();
    return () => {
      unsubscribe();
      stopCapture();
    };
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
      ? "Ключи могли остаться в локальных настройках для восстановления"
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

  return (
    <div className="space-y-3">
      <Label>
        <Activity size={16} className="mr-1 inline" />
        Состояние приложения
      </Label>
      <div className="divide-y divide-border rounded-md border border-border">
        <DiagnosticRow label="Версия NOVA" value={`v${version}`} />
        <DiagnosticRow
          label="Среда запуска"
          value={nativeHost ? "Настольное приложение Tauri" : "Браузерная версия"}
          detail={typeof navigator !== "undefined" ? navigator.platform : undefined}
        />
        <DiagnosticRow
          label="Состояние сети"
          value={typeof navigator !== "undefined" ? (navigator.onLine ? "Сетевое соединение отмечено как доступное" : "Нет соединения по данным браузера") : "Недоступно"}
          detail="Это локальный индикатор; доступность конкретного API проверяется отдельно"
        />
        <DiagnosticRow
          label="Потоки процессора"
          value={typeof navigator !== "undefined" && navigator.hardwareConcurrency ? String(navigator.hardwareConcurrency) : "Недоступно"}
        />
        <DiagnosticRow
          label="Язык системы/браузера"
          value={typeof navigator !== "undefined" ? navigator.language : "Недоступно"}
        />
        <DiagnosticRow
          label="Параметры ИИ"
          value={apiConfigured ? "Адрес и модель указаны" : "Не настроены"}
          detail="Это проверка заполнения настроек, а не тест доступности API"
        />
        <DiagnosticRow
          label="Хранение ключей API"
          value={keyStorageLabel}
          detail={keyStorageDetail}
        />
      </div>

      <Label>
        <Activity size={16} className="mr-1 inline" />
        Возможности настольной среды
      </Label>
      <div className="divide-y divide-border rounded-md border border-border">
        <DiagnosticRow
          label="Проверка Tauri"
          value={platformCheck === "checking" ? "Проверяется…" : platformCheck === "available" ? "Команда диагностики отвечает" : platformCheck === "unavailable" ? "Команда недоступна" : "Не применяется в браузере"}
          detail="Проверяется ответ встроенной команды, а не системные разрешения macOS"
        />
        {([
          ["Удалённые потоки MCP", "remoteStreaming"],
          ["Локальные MCP-процессы", "stdio"],
          ["OAuth loopback", "oauthLoopback"],
          ["Скрипты навыков", "skillScripts"],
          ["Локальные ИИ-агенты", "localAgents"],
        ] as const).map(([label, key]) => (
          <DiagnosticRow
            key={key}
            label={label}
            value={platformCapabilities ? (platformCapabilities[key] ? "Поддерживается сборкой" : "Не поддерживается") : "Нет данных"}
          />
        ))}
      </div>

      <Label>
        <ShieldAlert size={16} className="mr-1 inline" />
        Сетевой контроль macOS
      </Label>
      <div className="space-y-2 rounded-md border border-border p-3">
        <p className="text-sm">
          LuLu от Objective-See — отдельный firewall для контроля исходящих соединений приложений macOS.
          Он не входит в NOVA и не устанавливается автоматически.
        </p>
        <p className="text-xs text-muted-foreground">
          Для установки macOS потребует вручную разрешить Network Extension и System Extension.
          После включения проверьте, что правила не блокируют нужные API, MCP-серверы и локальные модели.
        </p>
        <a
          href="https://objective-see.org/products/lulu.html"
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-2 text-sm text-primary underline-offset-4 hover:underline"
        >
          Официальный сайт и инструкция LuLu
          <ExternalLink size={13} />
        </a>
      </div>

      <Label>
        <Activity size={16} className="mr-1 inline" />
        Данные приложения
      </Label>
      <div className="divide-y divide-border rounded-md border border-border">
        <DiagnosticRow
          label="Оценённый объём данных NOVA"
          value={domainTotalBytes === null ? "Недоступно" : formatBytes(domainTotalBytes)}
          detail={domainErrorCount === null ? "Проверка не завершена" : domainErrorCount > 0 ? `Не удалось оценить разделов: ${domainErrorCount}` : "Все разделы проверены"}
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

      <Label>
        <Activity size={16} className="mr-1 inline" />
        Браузерное хранилище
      </Label>
      <div className="divide-y divide-border rounded-md border border-border">
        <DiagnosticRow
          label="Использовано"
          value={formatBytes(estimate?.usage)}
          detail={browserUsage}
        />
        <DiagnosticRow
          label="Доступная квота"
          value={formatBytes(estimate?.quota)}
        />
        <DiagnosticRow
          label="Оценка хранилища"
          value={
            estimateAvailable === null
              ? "Проверка не завершена"
              : estimateAvailable
                ? "Получена"
                : "Недоступна в этой среде"
          }
        />
      </div>

      {storageStatus === "unavailable" ? (
        <p className="flex gap-2 text-xs text-amber-600" role="status">
          <ShieldAlert size={15} className="mt-0.5 shrink-0" />
          Системное хранилище ключей не подтвердило доступность. Проверьте разрешения macOS и повторите запуск; NOVA сохраняет резервные данные, чтобы не потерять существующие ключи.
        </p>
      ) : (
        <p className="flex gap-2 text-xs text-muted-foreground">
          <CircleHelp size={15} className="mt-0.5 shrink-0" />
          Оценка браузерного хранилища не включает все файлы macOS, Keychain, папки проектов и данные моделей на диске.
        </p>
      )}

      <Label>
        <Activity size={16} className="mr-1 inline" />
        Ошибки приложения
      </Label>
      <div className="space-y-2 rounded-md border border-border p-3">
        <p className="text-xs text-muted-foreground">
          Сохранено событий: {appErrors.length}. Записываются только тип и время ошибки;
          сообщения, стек вызовов, адреса запросов и содержимое данных не собираются.
        </p>
        {appErrors.length === 0 ? (
          <p className="text-sm text-muted-foreground">Ошибок пока не зарегистрировано.</p>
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
          <Trash2 size={13} />
          Очистить журнал ошибок
        </button>
      </div>

      <button
        type="button"
        onClick={() => void refresh()}
        disabled={checking}
        className="inline-flex h-9 items-center gap-2 rounded-md border border-input px-3 text-sm hover:bg-accent disabled:opacity-50"
      >
        <RefreshCw size={14} className={checking ? "animate-spin" : ""} />
        {checking ? "Проверка…" : "Обновить диагностику"}
      </button>
    </div>
  );
}
