// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearAppErrorLog,
  getAppErrorLog,
  startAppErrorCapture,
  subscribeAppErrorLog,
} from "./app-error-log";

describe("safe application error log", () => {
  let stop: (() => void) | undefined;

  beforeEach(() => {
    localStorage.clear();
    clearAppErrorLog();
  });

  afterEach(() => {
    stop?.();
    stop = undefined;
    vi.restoreAllMocks();
  });

  it("stores only fixed summaries and timestamps, never raw error details", () => {
    stop = startAppErrorCapture();
    const secret = "sk-live-secret-sentinel";
    window.dispatchEvent(
      new ErrorEvent("error", {
        message: `Authorization: Bearer ${secret}`,
        filename: "https://example.test/?api_key=private",
        error: new Error(secret),
      }),
    );

    const entries = getAppErrorLog();
    expect(entries).toHaveLength(1);
    expect(entries[0].summary).toBe("Необработанная ошибка JavaScript");
    expect(JSON.stringify(entries)).not.toContain(secret);
    expect(JSON.stringify(entries)).not.toContain("example.test");
    expect(JSON.stringify(entries)).not.toContain("api_key");
  });

  it("records unhandled rejection type without inspecting its reason", () => {
    stop = startAppErrorCapture();
    window.dispatchEvent(new Event("unhandledrejection"));
    expect(getAppErrorLog()[0]).toMatchObject({
      source: "unhandled_rejection",
      summary: "Необработанное отклонение Promise",
    });
  });

  it("bounds history and supports subscriptions and clearing", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeAppErrorLog(listener);
    stop = startAppErrorCapture();
    for (let index = 0; index < 60; index += 1) {
      window.dispatchEvent(new ErrorEvent("error"));
    }
    expect(getAppErrorLog()).toHaveLength(50);
    expect(listener).toHaveBeenCalled();
    clearAppErrorLog();
    expect(getAppErrorLog()).toEqual([]);
    unsubscribe();
  });

  it("isolates throwing subscribers from diagnostics and other listeners", () => {
    const broken = vi.fn(() => {
      throw new Error("subscriber failure");
    });
    const healthy = vi.fn();
    const unsubscribeBroken = subscribeAppErrorLog(broken);
    const unsubscribeHealthy = subscribeAppErrorLog(healthy);
    stop = startAppErrorCapture();

    expect(() => window.dispatchEvent(new ErrorEvent("error"))).not.toThrow();
    expect(getAppErrorLog()).toHaveLength(1);
    expect(broken).toHaveBeenCalled();
    expect(healthy).toHaveBeenCalled();

    expect(() => clearAppErrorLog()).not.toThrow();
    expect(getAppErrorLog()).toEqual([]);
    unsubscribeBroken();
    unsubscribeHealthy();
  });

  it("removes global handlers when capture is stopped", () => {
    stop = startAppErrorCapture();
    stop();
    stop = undefined;
    window.dispatchEvent(new ErrorEvent("error"));
    expect(getAppErrorLog()).toEqual([]);
  });
});
