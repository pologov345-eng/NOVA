import type {
  ProviderRouteHistoryEntry,
  ProviderRouteOperation,
} from "./generator-types";
import type { ProviderRouteSelection } from "./provider-router";

const MAX_PROVIDER_ROUTE_HISTORY = 8;

function safeDisplayValue(value: string, maxLength: number): string {
  return value.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, maxLength);
}

/** Convert a live route into a bounded, credential-free history record. */
export function createProviderRouteHistoryEntry(
  route: ProviderRouteSelection,
  operation: ProviderRouteOperation,
  recordedAt = Date.now(),
): ProviderRouteHistoryEntry {
  const selectionReason =
    route.selectionReason ??
    (route.method === "manual"
      ? "manual"
      : route.method === "automatic"
        ? "best_match"
        : "saved_model");
  return {
    operation,
    providerName: safeDisplayValue(route.connection.name, 64) || "AI provider",
    model: safeDisplayValue(route.model, 128) || "unknown model",
    method: route.method,
    selectionReason,
    excludedProviders: (route.excludedProviders ?? []).slice(0, 3).map((item) => ({
      providerName: safeDisplayValue(item.providerName, 64) || "AI provider",
      reason: item.reason,
      ...(item.failureKind ? { failureKind: item.failureKind } : {}),
    })),
    recordedAt: Number.isFinite(recordedAt) ? recordedAt : Date.now(),
  };
}

/** Keep only the most recent entries so message metadata stays compact. */
export function appendProviderRouteHistory(
  history: readonly ProviderRouteHistoryEntry[] | undefined,
  entry: ProviderRouteHistoryEntry,
): ProviderRouteHistoryEntry[] {
  return [...(history ?? []), entry].slice(-MAX_PROVIDER_ROUTE_HISTORY);
}
