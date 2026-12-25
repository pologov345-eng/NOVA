import { describe, expect, it } from "vitest";
import { shouldAttemptAutomaticProviderFailover } from "./provider-failover";

describe("automatic provider failover policy", () => {
  const base = {
    runtime: "api" as const,
    modelSelectionMode: "automatic" as const,
    failureKind: "network" as const,
    hasObservableOutput: false,
    isInternalRun: false,
  };

  it("allows an alternate route after a provider request fails before output", () => {
    expect(shouldAttemptAutomaticProviderFailover(base)).toBe(true);
  });

  it("does not fail over after any answer, reasoning, tool call or project change", () => {
    expect(
      shouldAttemptAutomaticProviderFailover({
        ...base,
        hasObservableOutput: true,
      }),
    ).toBe(false);
  });

  it("respects a manually selected provider", () => {
    expect(
      shouldAttemptAutomaticProviderFailover({
        ...base,
        modelSelectionMode: "manual",
      }),
    ).toBe(false);
  });

  it("does not switch providers for local runtimes", () => {
    expect(
      shouldAttemptAutomaticProviderFailover({
        ...base,
        runtime: "localCli",
      }),
    ).toBe(false);
  });

  it("does not retry application, tool or user-permission errors", () => {
    expect(
      shouldAttemptAutomaticProviderFailover({
        ...base,
        failureKind: null,
      }),
    ).toBe(false);
  });

  it("does not replay internal maintenance tasks", () => {
    expect(
      shouldAttemptAutomaticProviderFailover({
        ...base,
        isInternalRun: true,
      }),
    ).toBe(false);
  });
});
