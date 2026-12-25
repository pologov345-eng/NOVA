import type { ProviderConnectionFailureKind } from "./provider-router";

export interface AutomaticProviderFailoverEligibility {
  runtime: "api" | "localCli";
  modelSelectionMode?: "automatic" | "manual";
  failureKind: ProviderConnectionFailureKind | null;
  hasObservableOutput: boolean;
  isInternalRun: boolean;
}

/**
 * Automatic failover is safe only when the provider request failed before
 * NOVA exposed an answer, started a tool, or changed the project. Manual
 * provider choice and internal maintenance runs are intentionally excluded.
 */
export function shouldAttemptAutomaticProviderFailover(
  input: AutomaticProviderFailoverEligibility,
): boolean {
  return (
    input.runtime === "api" &&
    input.modelSelectionMode !== "manual" &&
    input.failureKind !== null &&
    !input.hasObservableOutput &&
    !input.isInternalRun
  );
}
