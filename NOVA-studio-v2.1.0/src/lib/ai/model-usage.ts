import type { ModelUsage } from "./generator-types";

export interface ModelUsageMessage {
  /** Stable persisted ID lets forked/branched transcript copies count once. */
  id?: string;
  role?: string;
  metadata?: {
    modelUsage?: unknown;
    localCli?: { provider?: unknown; usage?: unknown };
  };
}

export interface ModelUsageTotals {
  requests: number;
  apiRequests: number;
  localCliRequests: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cachedInputTokens: number;
  reasoningTokens: number;
}

export interface ModelUsageTask {
  kind?: string;
  usage?: unknown;
}

type UnknownRecord = Record<string, unknown>;

function asRecord(value: unknown): UnknownRecord | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as UnknownRecord
    : undefined;
}

function safeTokenCount(value: unknown): number | undefined {
  return typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= 1_000_000_000_000
    ? value
    : undefined;
}

function safeProvider(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const provider = value.trim();
  return /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(provider) ? provider : undefined;
}

function safeModel(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const model = value.trim();
  return /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,159}$/.test(model) ? model : undefined;
}

/** Strict allow-list for persisted usage metadata; unknown provider fields never survive. */
export function sanitizeModelUsage(value: unknown): ModelUsage | undefined {
  const raw = asRecord(value);
  if (!raw || (raw.runtime !== "api" && raw.runtime !== "local_cli")) return undefined;
  const provider = safeProvider(raw.provider);
  if (!provider) return undefined;
  const inputTokens = safeTokenCount(raw.inputTokens);
  const outputTokens = safeTokenCount(raw.outputTokens);
  const totalTokens = safeTokenCount(raw.totalTokens);
  const cachedInputTokens = safeTokenCount(raw.cachedInputTokens);
  const reasoningTokens = safeTokenCount(raw.reasoningTokens);
  if (
    inputTokens === undefined &&
    outputTokens === undefined &&
    totalTokens === undefined &&
    cachedInputTokens === undefined &&
    reasoningTokens === undefined
  ) return undefined;
  const model = safeModel(raw.model);
  return {
    runtime: raw.runtime,
    provider,
    ...(model ? { model } : {}),
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
    ...(totalTokens !== undefined ? { totalTokens } : {}),
    ...(cachedInputTokens !== undefined ? { cachedInputTokens } : {}),
    ...(reasoningTokens !== undefined ? { reasoningTokens } : {}),
  };
}

/** Converts AI SDK or Local CLI token usage into one stable schema. */
export function normalizeModelUsage(
  runtime: ModelUsage["runtime"],
  provider: string,
  model: string | undefined,
  usage: unknown,
): ModelUsage | undefined {
  const raw = asRecord(usage);
  if (!raw) return undefined;
  const inputDetails = asRecord(raw.inputTokenDetails);
  const outputDetails = asRecord(raw.outputTokenDetails);
  return sanitizeModelUsage({
    runtime,
    provider,
    model,
    inputTokens: raw.inputTokens,
    outputTokens: raw.outputTokens,
    totalTokens: raw.totalTokens,
    cachedInputTokens: raw.cachedInputTokens ?? inputDetails?.cacheReadTokens,
    reasoningTokens: raw.reasoningTokens ?? outputDetails?.reasoningTokens,
  });
}

/** Accepts only a complete, bounded aggregate suitable for the task journal. */
export function sanitizeModelUsageTotals(value: unknown): ModelUsageTotals | undefined {
  const raw = asRecord(value);
  if (!raw) return undefined;
  const keys: Array<keyof ModelUsageTotals> = [
    "requests",
    "apiRequests",
    "localCliRequests",
    "inputTokens",
    "outputTokens",
    "totalTokens",
    "cachedInputTokens",
    "reasoningTokens",
  ];
  const values = Object.fromEntries(
    keys.map((key) => [key, safeTokenCount(raw[key])]),
  ) as Record<keyof ModelUsageTotals, number | undefined>;
  if (keys.some((key) => values[key] === undefined)) return undefined;
  if (values.apiRequests! + values.localCliRequests! > values.requests!) return undefined;
  return Object.fromEntries(keys.map((key) => [key, values[key]])) as unknown as ModelUsageTotals;
}

function boundedSum(current: number, addition: number): number {
  return Math.min(Number.MAX_SAFE_INTEGER, current + addition);
}

/** Aggregates current message records and backward-compatible Local CLI metadata. */
export function aggregateModelUsage(
  messages: readonly ModelUsageMessage[],
  subagentTasks: readonly ModelUsageTask[] = [],
): ModelUsageTotals {
  const totals: ModelUsageTotals = {
    requests: 0,
    apiRequests: 0,
    localCliRequests: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    cachedInputTokens: 0,
    reasoningTokens: 0,
  };

  const seenMessageIds = new Set<string>();
  for (const message of messages) {
    if (message.role !== "assistant" || !message.metadata) continue;
    const metadata = message.metadata;
    const legacyLocal = asRecord(metadata.localCli);
    const usage = sanitizeModelUsage(metadata.modelUsage) ??
      (legacyLocal
        ? normalizeModelUsage(
            "local_cli",
            typeof legacyLocal.provider === "string" ? legacyLocal.provider : "",
            undefined,
            legacyLocal.usage,
          )
        : undefined);
    if (!usage) continue;
    if (message.id && seenMessageIds.has(message.id)) continue;
    if (message.id) seenMessageIds.add(message.id);

    totals.requests = boundedSum(totals.requests, 1);
    if (usage.runtime === "api") {
      totals.apiRequests = boundedSum(totals.apiRequests, 1);
    } else {
      totals.localCliRequests = boundedSum(totals.localCliRequests, 1);
    }
    if (usage.inputTokens !== undefined) totals.inputTokens = boundedSum(totals.inputTokens, usage.inputTokens);
    if (usage.outputTokens !== undefined) totals.outputTokens = boundedSum(totals.outputTokens, usage.outputTokens);
    if (usage.cachedInputTokens !== undefined) totals.cachedInputTokens = boundedSum(totals.cachedInputTokens, usage.cachedInputTokens);
    if (usage.reasoningTokens !== undefined) totals.reasoningTokens = boundedSum(totals.reasoningTokens, usage.reasoningTokens);
    const requestTotal = usage.totalTokens ?? ((usage.inputTokens ?? 0) + (usage.outputTokens ?? 0));
    totals.totalTokens = boundedSum(totals.totalTokens, requestTotal);
  }

  for (const task of subagentTasks) {
    if (task.kind !== "subagent" && task.kind !== "auxiliary") continue;
    const usage = sanitizeModelUsageTotals(task.usage);
    if (!usage) continue;
    totals.requests = boundedSum(totals.requests, usage.requests);
    totals.apiRequests = boundedSum(totals.apiRequests, usage.apiRequests);
    totals.localCliRequests = boundedSum(totals.localCliRequests, usage.localCliRequests);
    totals.inputTokens = boundedSum(totals.inputTokens, usage.inputTokens);
    totals.outputTokens = boundedSum(totals.outputTokens, usage.outputTokens);
    totals.totalTokens = boundedSum(totals.totalTokens, usage.totalTokens);
    totals.cachedInputTokens = boundedSum(totals.cachedInputTokens, usage.cachedInputTokens);
    totals.reasoningTokens = boundedSum(totals.reasoningTokens, usage.reasoningTokens);
  }

  return totals;
}
