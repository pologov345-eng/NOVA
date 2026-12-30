import { describe, expect, it } from "vitest";
import {
  appendProviderRouteHistory,
  createProviderRouteHistoryEntry,
} from "./provider-route-history";
import type { ProviderRouteSelection } from "./provider-router";

function route(overrides: Partial<ProviderRouteSelection> = {}): ProviderRouteSelection {
  return {
    connection: {
      id: "profile-1",
      name: "  Qwen\u0000 Cloud  ",
      source: "profile",
      apiType: "openai-compatible",
      apiBaseUrl: "https://secret-endpoint.example/v1",
      apiKey: "never-persist-this-secret",
      model: "qwen3-coder-480b",
    },
    model: "qwen3-coder-480b",
    method: "automatic",
    task: "coding",
    selectionReason: "failover",
    excludedProviders: [
      { providerName: "OpenAI\u0007", reason: "cooldown", failureKind: "server" },
      { providerName: "Provider 2", reason: "authentication", failureKind: "auth" },
      { providerName: "Provider 3", reason: "catalogue_unavailable", failureKind: "network" },
      { providerName: "Provider 4", reason: "no_compatible_model" },
    ],
    ...overrides,
  } as ProviderRouteSelection;
}

describe("provider route history", () => {
  it("stores bounded, sanitized metadata without credentials or endpoints", () => {
    const entry = createProviderRouteHistoryEntry(route(), "retry", 1234);
    expect(entry).toEqual({
      operation: "retry",
      providerName: "Qwen Cloud",
      model: "qwen3-coder-480b",
      method: "automatic",
      selectionReason: "failover",
      excludedProviders: [
        { providerName: "OpenAI", reason: "cooldown", failureKind: "server" },
        { providerName: "Provider 2", reason: "authentication", failureKind: "auth" },
        { providerName: "Provider 3", reason: "catalogue_unavailable", failureKind: "network" },
      ],
      recordedAt: 1234,
    });
    expect(JSON.stringify(entry)).not.toContain("never-persist-this-secret");
    expect(JSON.stringify(entry)).not.toContain("secret-endpoint");
  });

  it("retains a budget-exhausted exclusion without storing provider credentials", () => {
    const entry = createProviderRouteHistoryEntry(
      route({
        excludedProviders: [
          { providerName: "OpenRouter", reason: "budget_exhausted" },
        ],
      }),
      "generate",
      20,
    );
    expect(entry.excludedProviders).toEqual([
      { providerName: "OpenRouter", reason: "budget_exhausted" },
    ]);
  });

  it("normalizes the selection reason for older route producers", () => {
    const entry = createProviderRouteHistoryEntry(
      route({ selectionReason: undefined, method: "fallback" }),
      "generate",
      10,
    );
    expect(entry.selectionReason).toBe("saved_model");
  });

  it("keeps only the latest eight route attempts", () => {
    const entries = Array.from({ length: 10 }, (_, index) =>
      createProviderRouteHistoryEntry(route(), "generate", index),
    );
    expect(appendProviderRouteHistory(entries.slice(0, 7), entries[7])).toHaveLength(8);
    const bounded = appendProviderRouteHistory(entries, entries[9]);
    expect(bounded).toHaveLength(8);
    expect(bounded[0].recordedAt).toBe(3);
  });
});
