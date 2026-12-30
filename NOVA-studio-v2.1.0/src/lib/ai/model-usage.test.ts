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
        modelUsage: { runtime: "api", provider: "openai", inputTokens: -10 },
      } },
    ]);
    expect(totals).toEqual({
      requests: 3, apiRequests: 1, localCliRequests: 2,
      inputTokens: 132, outputTokens: 58, totalTokens: 190,
      cachedInputTokens: 0, reasoningTokens: 0,
    });
  });

  it("counts a persisted assistant response only once across branch and project copies", () => {
    const shared = {
      id: "shared-response",
      role: "assistant",
      metadata: {
        modelUsage: {
          runtime: "api",
          provider: "openai",
          inputTokens: 20,
          outputTokens: 20,
          totalTokens: 40,
        },
      },
    };
    const branchOnly = {
      id: "branch-response",
      role: "assistant",
      metadata: {
        modelUsage: {
          runtime: "api",
          provider: "openai",
          inputTokens: 30,
          outputTokens: 30,
          totalTokens: 60,
        },
      },
    };

    const totals = aggregateModelUsage([
      shared,
      { ...shared },
      branchOnly,
      { ...shared },
    ]);

    expect(totals).toEqual({
      requests: 2,
      apiRequests: 2,
      localCliRequests: 0,
      inputTokens: 50,
      outputTokens: 50,
      totalTokens: 100,
      cachedInputTokens: 0,
      reasoningTokens: 0,
    });
  });

  it("includes only safe subagent usage summaries in project-wide totals", () => {
    const totals = aggregateModelUsage(
      [{
        role: "assistant",
        metadata: {
          modelUsage: {
            runtime: "api",
            provider: "openai",
            inputTokens: 100,
            outputTokens: 20,
            totalTokens: 120,
          },
        },
      }],
      [
        {
          kind: "subagent",
          usage: {
            requests: 2,
            apiRequests: 1,
            localCliRequests: 1,
            inputTokens: 80,
            outputTokens: 20,
            totalTokens: 100,
            cachedInputTokens: 10,
            reasoningTokens: 5,
            apiKey: "DO NOT STORE",
          },
        },
        {
          kind: "conversation",
          usage: {
            requests: 99,
            apiRequests: 99,
            localCliRequests: 0,
            inputTokens: 999,
            outputTokens: 999,
            totalTokens: 1998,
            cachedInputTokens: 0,
            reasoningTokens: 0,
          },
        },
        {
          kind: "subagent",
          usage: { requests: 1, inputTokens: -1 },
        },
      ],
    );

    expect(totals).toEqual({
      requests: 3,
      apiRequests: 2,
      localCliRequests: 1,
      inputTokens: 180,
      outputTokens: 40,
      totalTokens: 220,
      cachedInputTokens: 10,
      reasoningTokens: 5,
    });
  });

  it("includes safe auxiliary utility and Design Review usage totals", () => {
    const totals = aggregateModelUsage(
      [{ role: "assistant", metadata: { modelUsage: {
        runtime: "api", provider: "openai", inputTokens: 10, outputTokens: 5, totalTokens: 15,
      } } }],
      [{
        kind: "auxiliary",
        usage: {
          requests: 2, apiRequests: 1, localCliRequests: 1,
          inputTokens: 40, outputTokens: 10, totalTokens: 50,
          cachedInputTokens: 5, reasoningTokens: 2,
        },
      }],
    );
    expect(totals).toEqual({
      requests: 3, apiRequests: 2, localCliRequests: 1,
      inputTokens: 50, outputTokens: 15, totalTokens: 65,
      cachedInputTokens: 5, reasoningTokens: 2,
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
