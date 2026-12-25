import { describe, expect, it } from "vitest";
import { aggregateModelUsage, normalizeModelUsage, sanitizeModelUsage } from "./model-usage";

describe("model usage accounting", () => {
  it("normalizes AI SDK v7 cache and reasoning details without guessing missing values", () => {
    expect(normalizeModelUsage("api", "openai-compatible", "provider/model-v2", {
      inputTokens: 120,
      outputTokens: 55,
      totalTokens: 175,
      inputTokenDetails: { cacheReadTokens: 30, cacheWriteTokens: 5 },
      outputTokenDetails: { reasoningTokens: 12, textTokens: 43 },
      raw: { private: "must not persist" },
    })).toEqual({
      runtime: "api", provider: "openai-compatible", model: "provider/model-v2",
      inputTokens: 120, outputTokens: 55, totalTokens: 175,
      cachedInputTokens: 30, reasoningTokens: 12,
    });
  });

  it("rejects malformed or unsafe usage fields and strips unknown properties", () => {
    expect(sanitizeModelUsage({
      runtime: "api", provider: "https://provider.example/api?key=secret",
      model: "private model", inputTokens: -1,
      outputTokens: Number.POSITIVE_INFINITY, apiKey: "DO NOT STORE",
    })).toBeUndefined();
    expect(sanitizeModelUsage({
      runtime: "api", provider: "openai", model: "gpt-4.1", inputTokens: 42,
      apiKey: "DO NOT STORE", prompt: "DO NOT STORE",
    })).toEqual({ runtime: "api", provider: "openai", model: "gpt-4.1", inputTokens: 42 });
  });

  it("aggregates API and Local CLI usage once, including older stored Local CLI messages", () => {
    const totals = aggregateModelUsage([
      { role: "user", metadata: { modelUsage: { runtime: "api", provider: "openai", inputTokens: 999 } } },
      { role: "assistant", metadata: { modelUsage: {
        runtime: "api", provider: "openai", inputTokens: 120, outputTokens: 55, totalTokens: 175,
      } } },
      { role: "assistant", metadata: {
        modelUsage: { runtime: "local_cli", provider: "codex", inputTokens: 8, outputTokens: 2 },
        localCli: { provider: "codex", usage: { inputTokens: 8, outputTokens: 2 } },
      } },
      { role: "assistant", metadata: {
        localCli: { provider: "claude-code", usage: { inputTokens: 4, outputTokens: 1 } },
      } },
      { role: "assistant", metadata: {
        modelUsage: { runtime: "api", provider: "openai", inputTokens: -10, outputTokens: 1 },
      } },
    ]);
    expect(totals).toEqual({
      requests: 3, apiRequests: 1, localCliRequests: 2,
      inputTokens: 132, outputTokens: 58, totalTokens: 190,
      cachedInputTokens: 0, reasoningTokens: 0,
    });
  });

  it("does not invent a total when a provider only reports cache details", () => {
    const totals = aggregateModelUsage([{
      role: "assistant",
      metadata: { modelUsage: { runtime: "api", provider: "openai", cachedInputTokens: 12 } },
    }]);
    expect(totals.totalTokens).toBe(0);
    expect(totals.cachedInputTokens).toBe(12);
    expect(totals.requests).toBe(1);
  });
});
