import { beforeEach, describe, expect, it } from "vitest";
import {
  sanitizePersistedModelUsageLedger,
  useModelUsageLedgerStore,
  waitForModelUsageLedgerHydration,
} from "./model-usage-ledger";

const usage = {
  requests: 2,
  apiRequests: 1,
  localCliRequests: 1,
  inputTokens: 80,
  outputTokens: 20,
  totalTokens: 100,
  cachedInputTokens: 10,
  reasoningTokens: 4,
};

describe("persistent delegated model usage ledger", () => {
  beforeEach(async () => {
    await waitForModelUsageLedgerHydration();
    useModelUsageLedgerStore.setState({
      subagentTotals: {
        requests: 0,
        apiRequests: 0,
        localCliRequests: 0,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        cachedInputTokens: 0,
        reasoningTokens: 0,
      },
      recordedSubagentTaskIds: [],
      auxiliaryTotals: {
        requests: 0, apiRequests: 0, localCliRequests: 0,
        inputTokens: 0, outputTokens: 0, totalTokens: 0,
        cachedInputTokens: 0, reasoningTokens: 0,
      },
      recordedAuxiliaryUsageIds: [],
      _hasHydrated: true,
    });
  });

  it("counts a delegated run exactly once even when its completion callback repeats", () => {
    const store = useModelUsageLedgerStore.getState();
    store.recordSubagentUsage("conversation-1:subagent:run-1", usage);
    store.recordSubagentUsage("conversation-1:subagent:run-1", usage);

    expect(useModelUsageLedgerStore.getState().subagentTotals).toEqual(usage);
    expect(useModelUsageLedgerStore.getState().recordedSubagentTaskIds).toEqual([
      "conversation-1:subagent:run-1",
    ]);
  });

  it("sanitizes persisted aggregates and discards credentials and malformed task IDs", () => {
    const sanitized = sanitizePersistedModelUsageLedger({
      subagentTotals: { ...usage, apiKey: "PRIVATE API KEY", prompt: "PRIVATE PROMPT" },
      recordedSubagentTaskIds: [
        "safe-run-1",
        "https://provider.example/?key=secret",
        "safe-run-1",
        "../unsafe",
      ],
      debugLog: "PRIVATE OUTPUT",
    });

    expect(sanitized).toEqual({
      subagentTotals: usage,
      recordedSubagentTaskIds: ["safe-run-1"],
      auxiliaryTotals: {
        requests: 0, apiRequests: 0, localCliRequests: 0,
        inputTokens: 0, outputTokens: 0, totalTokens: 0,
        cachedInputTokens: 0, reasoningTokens: 0,
      },
      recordedAuxiliaryUsageIds: [],
    });
    expect(JSON.stringify(sanitized)).not.toContain("PRIVATE");
  });

  it("counts utility and isolated review usage once by opaque operation ID", () => {
    const store = useModelUsageLedgerStore.getState();
    store.recordAuxiliaryUsage("utility:smart-title:run-1", usage);
    store.recordAuxiliaryUsage("utility:smart-title:run-1", usage);
    store.recordAuxiliaryUsage("design-review:run-2", usage);
    expect(useModelUsageLedgerStore.getState().auxiliaryTotals).toEqual({
      requests: 4, apiRequests: 2, localCliRequests: 2,
      inputTokens: 160, outputTokens: 40, totalTokens: 200,
      cachedInputTokens: 20, reasoningTokens: 8,
    });
    expect(useModelUsageLedgerStore.getState().recordedAuxiliaryUsageIds).toEqual([
      "utility:smart-title:run-1", "design-review:run-2",
    ]);
  });

  it("loads an older version-one ledger with empty auxiliary totals", () => {
    expect(sanitizePersistedModelUsageLedger({
      subagentTotals: usage,
      recordedSubagentTaskIds: ["old-subagent"],
    })).toMatchObject({
      auxiliaryTotals: {
        requests: 0, apiRequests: 0, localCliRequests: 0,
        inputTokens: 0, outputTokens: 0, totalTokens: 0,
        cachedInputTokens: 0, reasoningTokens: 0,
      },
      recordedAuxiliaryUsageIds: [],
    });
  });

  it("ignores invalid usage and invalid run identifiers", () => {
    const store = useModelUsageLedgerStore.getState();
    store.recordSubagentUsage("safe-run", {
      ...usage,
      totalTokens: -1,
    });
    store.recordSubagentUsage("https://provider.example", usage);

    expect(useModelUsageLedgerStore.getState().subagentTotals.requests).toBe(0);
    expect(useModelUsageLedgerStore.getState().recordedSubagentTaskIds).toEqual([]);
    store.recordAuxiliaryUsage("https://provider.example/?key=secret", usage);
    store.recordAuxiliaryUsage("safe-operation", { ...usage, totalTokens: -1 });
    expect(useModelUsageLedgerStore.getState().auxiliaryTotals.requests).toBe(0);
    expect(useModelUsageLedgerStore.getState().recordedAuxiliaryUsageIds).toEqual([]);
  });
});
