const STORAGE_KEY = "nova-safe-app-errors";
const MAX_ENTRIES = 50;

export type AppErrorSource = "window_error" | "unhandled_rejection";

export interface AppErrorEntry {
  id: string;
  at: number;
  source: AppErrorSource;
  summary: string;
}

const summaries: Record<AppErrorSource, string> = {
  window_error: "Необработанная ошибка JavaScript",
  unhandled_rejection: "Необработанное отклонение Promise",
};

const subscribers = new Set<() => void>();

function notify(): void {
  // A diagnostics subscriber must never turn error reporting (or clearing)
  // into a new application error or prevent other subscribers from updating.
  for (const listener of subscribers) {
    try {
      listener();
    } catch {
      // Subscriber failures are intentionally isolated from app behavior.
    }
  }
}

function readEntries(): AppErrorEntry[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    if (!Array.isArray(value)) return [];
    return value
      .filter(
        (entry): entry is AppErrorEntry =>
          Boolean(entry) &&
          typeof entry === "object" &&
          typeof entry.id === "string" &&
          typeof entry.at === "number" &&
          Number.isFinite(entry.at) &&
          (entry.source === "window_error" ||
            entry.source === "unhandled_rejection"),
      )
      .slice(-MAX_ENTRIES)
      .map((entry) => ({
        id: entry.id,
        at: entry.at,
        source: entry.source,
        summary: summaries[entry.source],
      }));
  } catch {
    return [];
  }
}

function persist(entries: readonly AppErrorEntry[]): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(entries.slice(-MAX_ENTRIES)));
    }
  } catch {
    // Diagnostics are best-effort and must never affect application behavior.
  }
  notify();
}

export function getAppErrorLog(): AppErrorEntry[] {
  return readEntries();
}

export function subscribeAppErrorLog(listener: () => void): () => void {
  subscribers.add(listener);
  return () => subscribers.delete(listener);
}

function record(source: AppErrorSource): void {
  const entry: AppErrorEntry = {
    id: globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`,
    at: Date.now(),
    source,
    summary: summaries[source],
  };
  persist([...readEntries(), entry]);
}

export function clearAppErrorLog(): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Clearing diagnostics must remain non-blocking.
  }
  notify();
}

/**
 * Captures only event type and timestamp. Error messages, stacks, rejection
 * reasons, URLs, request data, and credentials are deliberately never read.
 */
export function startAppErrorCapture(): () => void {
  if (typeof window === "undefined") return () => undefined;

  const onError = (event: Event) => {
    if (event instanceof ErrorEvent) record("window_error");
  };
  const onUnhandledRejection = () => record("unhandled_rejection");

  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onUnhandledRejection);
  return () => {
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onUnhandledRejection);
  };
}
