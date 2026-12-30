import { describe, expect, it } from "vitest";

import {
  normalizeSystemSettings,
  systemDefaults,
} from "./system";

describe("normalizeSystemSettings permission profile migration", () => {
  it("defaults older settings to task-based permissions", () => {
    const normalized = normalizeSystemSettings({
      ...systemDefaults,
      permissionProfile: undefined,
      permissionBrokerBypassEnabled: false,
    } as never);

    expect(normalized.permissionProfile).toBe("task");
    expect(normalized.permissionBrokerBypassEnabled).toBe(false);
  });

  it("migrates the legacy full-permissions toggle to work mode", () => {
    const normalized = normalizeSystemSettings({
      ...systemDefaults,
      permissionProfile: undefined,
      permissionBrokerBypassEnabled: true,
    } as never);

    expect(normalized.permissionProfile).toBe("trusted_work");
    expect(normalized.permissionBrokerBypassEnabled).toBe(true);
  });

  it("keeps explicit read-only stronger than a stale legacy bypass flag", () => {
    const normalized = normalizeSystemSettings({
      ...systemDefaults,
      permissionProfile: "read_only",
      permissionBrokerBypassEnabled: true,
    });

    expect(normalized.permissionProfile).toBe("read_only");
    expect(normalized.permissionBrokerBypassEnabled).toBe(false);
  });

  it("normalizes an unknown profile to task-based permissions", () => {
    const normalized = normalizeSystemSettings({
      ...systemDefaults,
      permissionProfile: "unknown",
      permissionBrokerBypassEnabled: false,
    } as never);

    expect(normalized.permissionProfile).toBe("task");
    expect(normalized.permissionBrokerBypassEnabled).toBe(false);
  });
});
