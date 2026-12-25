// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { createApiSecretAwareStorage, saveActiveApiSecret, useApiSecretStorageStatusStore } from "./secure-storage";

const SETTINGS_KEY = "open-builder-settings";
const SECRET_KEY = "nova-api-secrets-v1";

describe("API secret-aware settings storage", () => {
  it("writes the active browser API key and verifies it by reading it back", async () => {
    const status = await saveActiveApiSecret("verified-browser-key");
    const secrets = JSON.parse(localStorage.getItem(SECRET_KEY) ?? "{}");
    expect(secrets["nova.api.active"]).toBe("verified-browser-key");
    expect(status).toBe("browser");
    expect(useApiSecretStorageStatusStore.getState().status).toBe("browser");
  });

  it("does not report success when browser storage cannot persist the API key", async () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("Storage quota exceeded");
    });
    await expect(saveActiveApiSecret("cannot-save")).rejects.toThrow();
    setItem.mockRestore();
  });

  beforeEach(() => {
    localStorage.clear();
    vi.mocked(invoke).mockReset();
    delete (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  });

  it("probes an allowed Keychain account on a fresh native install", async () => {
    Object.defineProperty(window, "__TAURI_INTERNALS__", { value: {}, configurable: true });
    vi.mocked(invoke).mockResolvedValue(null as never);

    const storage = createApiSecretAwareStorage();
    expect(await storage.getItem(SETTINGS_KEY)).toBeNull();

    expect(invoke).toHaveBeenCalledWith("get_app_secret", {
      account: "nova.api.active",
    });
    expect(useApiSecretStorageStatusStore.getState().status).toBe("secure");
  });

  it("migrates legacy API keys out of persisted settings and restores them in memory", async () => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({
      state: { ai: {
        apiKey: "legacy-active-key",
        apiProfiles: [{ id: "profile-1", name: "Local", apiKey: "legacy-profile-key" }],
      } },
      version: 1,
    }));

    const storage = createApiSecretAwareStorage();
    const hydrated = await storage.getItem(SETTINGS_KEY);
    const hydratedAI = JSON.parse(hydrated ?? "{}").state.ai;
    const persistedAI = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}").state.ai;
    const secrets = JSON.parse(localStorage.getItem(SECRET_KEY) ?? "{}");

    expect(hydratedAI.apiKey).toBe("legacy-active-key");
    expect(hydratedAI.apiProfiles[0].apiKey).toBe("legacy-profile-key");
    expect(persistedAI.apiKey).toBe("");
    expect(persistedAI.apiProfiles[0]).not.toHaveProperty("apiKey");
    expect(secrets["nova.api.active"]).toBe("legacy-active-key");
    expect(secrets["nova.api.profile.profile-1"]).toBe("legacy-profile-key");
  });

  it("keeps active and profile secrets out of the settings JSON on writes", async () => {
    const storage = createApiSecretAwareStorage();
    await storage.setItem(SETTINGS_KEY, JSON.stringify({
      state: { ai: {
        apiKey: "active-key",
        apiProfiles: [{ id: "profile-2", name: "Remote", apiKey: "profile-key" }],
      } },
      version: 1,
    }));

    const persistedAI = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}").state.ai;
    const secrets = JSON.parse(localStorage.getItem(SECRET_KEY) ?? "{}");
    expect(persistedAI.apiKey).toBe("");
    expect(persistedAI.apiProfiles[0]).not.toHaveProperty("apiKey");
    expect(secrets["nova.api.active"]).toBe("active-key");
    expect(secrets["nova.api.profile.profile-2"]).toBe("profile-key");
  });

  it("does not persist API keys in settings if the native keyring is unavailable", async () => {
    Object.defineProperty(window, "__TAURI_INTERNALS__", { value: {}, configurable: true });
    vi.mocked(invoke).mockRejectedValue(new Error("Keychain unavailable"));

    const value = JSON.stringify({
      state: { ai: { apiKey: "keep-this-key", apiProfiles: [] } },
      version: 1,
    });
    const storage = createApiSecretAwareStorage();
    await storage.setItem(SETTINGS_KEY, value);
    const persistedAI = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}").state.ai;
    expect(persistedAI.apiKey).toBe("");
    expect(JSON.stringify(persistedAI)).not.toContain("keep-this-key");
    expect(useApiSecretStorageStatusStore.getState().status).toBe("unavailable");
  });

  it("keeps a legacy API key in memory but removes its persisted copy when Keychain migration fails", async () => {
    Object.defineProperty(window, "__TAURI_INTERNALS__", { value: {}, configurable: true });
    vi.mocked(invoke).mockRejectedValue(new Error("Keychain unavailable"));
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({
      state: { ai: { apiKey: "legacy-memory-only-key", apiProfiles: [] } },
      version: 1,
    }));

    const storage = createApiSecretAwareStorage();
    const hydrated = JSON.parse((await storage.getItem(SETTINGS_KEY)) ?? "{}").state.ai;
    const persistedAI = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}").state.ai;

    expect(hydrated.apiKey).toBe("legacy-memory-only-key");
    expect(persistedAI.apiKey).toBe("");
    expect(JSON.stringify(persistedAI)).not.toContain("legacy-memory-only-key");
    expect(useApiSecretStorageStatusStore.getState().status).toBe("unavailable");
  });

  it("does not rewrite an unchanged native API key on every settings update", async () => {
    Object.defineProperty(window, "__TAURI_INTERNALS__", { value: {}, configurable: true });
    vi.mocked(invoke).mockResolvedValue(undefined as never);

    const storage = createApiSecretAwareStorage();
    const value = JSON.stringify({
      state: { ai: { apiKey: "cached-native-key", apiProfiles: [] } },
      version: 1,
    });
    await storage.setItem(SETTINGS_KEY, value);
    await storage.setItem(SETTINGS_KEY, value);

    expect(invoke).toHaveBeenCalledWith("get_app_secret", {
      account: "nova.api.active",
    });
    expect(
      vi.mocked(invoke).mock.calls.filter(([command]) => command === "set_app_secret"),
    ).toHaveLength(1);
    expect(invoke).toHaveBeenCalledWith("set_app_secret", {
      account: "nova.api.active",
      secret: "cached-native-key",
    });
  });

  it("stores native active and profile secrets in Keychain, not in settings JSON", async () => {
    Object.defineProperty(window, "__TAURI_INTERNALS__", { value: {}, configurable: true });
    const keyring = new Map<string, string>();
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      const account = String((args as { account?: string } | undefined)?.account ?? "");
      if (command === "set_app_secret") {
        keyring.set(account, String((args as { secret?: string }).secret));
        return undefined as never;
      }
      if (command === "get_app_secret") {
        return (keyring.get(account) ?? null) as never;
      }
      if (command === "delete_app_secret") {
        keyring.delete(account);
        return undefined as never;
      }
      throw new Error(`Unexpected keyring command: ${command}`);
    });

    const storage = createApiSecretAwareStorage();
    await storage.setItem(SETTINGS_KEY, JSON.stringify({
      state: { ai: {
        apiKey: "native-active-secret",
        apiProfiles: [{ id: "native-profile", name: "Cloud", apiKey: "native-profile-secret" }],
      } },
      version: 1,
    }));

    const persisted = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}").state.ai;
    expect(persisted.apiKey).toBe("");
    expect(persisted.apiProfiles[0]).not.toHaveProperty("apiKey");
    expect(keyring.get("nova.api.active")).toBe("native-active-secret");
    expect(keyring.get("nova.api.profile.native-profile")).toBe("native-profile-secret");
    expect(localStorage.getItem(SECRET_KEY)).toBeNull();

    // Reload the module to clear its in-memory cache and simulate a fresh app
    // session reading credentials back from the operating-system keyring.
    vi.resetModules();
    const { createApiSecretAwareStorage: createFreshStorage } = await import("./secure-storage");
    const hydrated = JSON.parse(
      (await createFreshStorage().getItem(SETTINGS_KEY)) ?? "{}",
    ).state.ai;
    expect(hydrated.apiKey).toBe("native-active-secret");
    expect(hydrated.apiProfiles[0].apiKey).toBe("native-profile-secret");
  });

  it("deletes profile secrets when a saved profile is removed", async () => {
    const storage = createApiSecretAwareStorage();
    await storage.setItem(SETTINGS_KEY, JSON.stringify({
      state: { ai: {
        apiKey: "",
        apiProfiles: [{ id: "removed-profile", name: "Old", apiKey: "old-key" }],
      } },
      version: 1,
    }));
    await storage.setItem(SETTINGS_KEY, JSON.stringify({
      state: { ai: { apiKey: "", apiProfiles: [] } },
      version: 1,
    }));

    const secrets = JSON.parse(localStorage.getItem(SECRET_KEY) ?? "{}");
    expect(secrets["nova.api.profile.removed-profile"]).toBeUndefined();
  });

  it("rolls back partial Keychain cleanup and retains settings after a later deletion fails", async () => {
    Object.defineProperty(window, "__TAURI_INTERNALS__", { value: {}, configurable: true });
    const keyring = new Map<string, string>();
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      const account = String((args as { account?: string } | undefined)?.account ?? "");
      if (command === "set_app_secret") {
        keyring.set(account, String((args as { secret?: string }).secret));
        return undefined as never;
      }
      if (command === "get_app_secret") {
        return (keyring.get(account) ?? null) as never;
      }
      if (command === "delete_app_secret") {
        if (account === "nova.api.profile.keep-profile") {
          throw new Error("Keychain deletion failed");
        }
        keyring.delete(account);
        return undefined as never;
      }
      throw new Error(`Unexpected keyring command: ${command}`);
    });

    const storage = createApiSecretAwareStorage();
    await storage.setItem(SETTINGS_KEY, JSON.stringify({
      state: { ai: {
        apiKey: "keep-native-key",
        apiProfiles: [{ id: "keep-profile", name: "Cloud", apiKey: "keep-profile-key" }],
      } },
      version: 1,
    }));
    const persistedBeforeRemoval = localStorage.getItem(SETTINGS_KEY);

    await storage.removeItem(SETTINGS_KEY);

    expect(localStorage.getItem(SETTINGS_KEY)).toBe(persistedBeforeRemoval);
    expect(keyring.get("nova.api.active")).toBe("keep-native-key");
    expect(keyring.get("nova.api.profile.keep-profile")).toBe("keep-profile-key");
  });

  it("rolls back partial Keychain writes without retaining plaintext recovery copies", async () => {
    Object.defineProperty(window, "__TAURI_INTERNALS__", { value: {}, configurable: true });
    const keyring = new Map<string, string>();
    let failNextProfileWrite = false;
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      const account = String((args as { account?: string } | undefined)?.account ?? "");
      if (command === "set_app_secret") {
        if (failNextProfileWrite && account === "nova.api.profile.transaction-profile") {
          failNextProfileWrite = false;
          throw new Error("Temporary Keychain write failure");
        }
        keyring.set(account, String((args as { secret?: string }).secret));
        return undefined as never;
      }
      if (command === "get_app_secret") {
        return (keyring.get(account) ?? null) as never;
      }
      if (command === "delete_app_secret") {
        keyring.delete(account);
        return undefined as never;
      }
      throw new Error(`Unexpected keyring command: ${command}`);
    });

    const storage = createApiSecretAwareStorage();
    const original = JSON.stringify({
      state: { ai: {
        apiKey: "original-active-key",
        apiProfiles: [{
          id: "transaction-profile",
          name: "Cloud",
          apiKey: "original-profile-key",
        }],
      } },
      version: 1,
    });
    await storage.setItem(SETTINGS_KEY, original);

    const updated = JSON.stringify({
      state: { ai: {
        apiKey: "updated-active-key",
        apiProfiles: [{
          id: "transaction-profile",
          name: "Cloud",
          apiKey: "updated-profile-key",
        }],
      } },
      version: 1,
    });
    failNextProfileWrite = true;
    await storage.setItem(SETTINGS_KEY, updated);

    // The failed multi-secret update restores the previous Keychain snapshot.
    // The new connection settings are persisted without either API key.
    expect(keyring.get("nova.api.active")).toBe("original-active-key");
    expect(keyring.get("nova.api.profile.transaction-profile")).toBe("original-profile-key");
    const persistedAI = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}").state.ai;
    expect(persistedAI.apiKey).toBe("");
    expect(persistedAI.apiProfiles[0]).not.toHaveProperty("apiKey");
    expect(JSON.stringify(persistedAI)).not.toContain("updated-active-key");
    expect(JSON.stringify(persistedAI)).not.toContain("updated-profile-key");

    // A fresh session recovers only the credentials that were actually
    // committed to Keychain; it never rehydrates them from plaintext settings.
    vi.resetModules();
    const { createApiSecretAwareStorage: createFreshStorage } = await import("./secure-storage");
    const hydrated = JSON.parse(
      (await createFreshStorage().getItem(SETTINGS_KEY)) ?? "{}",
    ).state.ai;
    expect(hydrated.apiKey).toBe("original-active-key");
    expect(hydrated.apiProfiles[0].apiKey).toBe("original-profile-key");
    expect(keyring.get("nova.api.active")).toBe("original-active-key");
    expect(keyring.get("nova.api.profile.transaction-profile")).toBe("original-profile-key");
  });

  it("finishes a failed settings removal on restart without restoring deleted Keychain secrets", async () => {
    Object.defineProperty(window, "__TAURI_INTERNALS__", { value: {}, configurable: true });
    const keyring = new Map<string, string>();
    let failProfileDeleteOnce = true;
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      const account = String((args as { account?: string } | undefined)?.account ?? "");
      if (command === "set_app_secret") {
        keyring.set(account, String((args as { secret?: string }).secret));
        return undefined as never;
      }
      if (command === "get_app_secret") return (keyring.get(account) ?? null) as never;
      if (command === "delete_app_secret") {
        if (account === "nova.api.profile.remove-recovery" && failProfileDeleteOnce) {
          failProfileDeleteOnce = false;
          throw new Error("Temporary Keychain deletion failure");
        }
        keyring.delete(account);
        return undefined as never;
      }
      throw new Error("Unexpected keyring command: " + command);
    });

    const storage = createApiSecretAwareStorage();
    await storage.setItem(SETTINGS_KEY, JSON.stringify({
      state: { ai: {
        apiKey: "remove-active-secret",
        apiProfiles: [{ id: "remove-recovery", name: "Cloud", apiKey: "remove-profile-secret" }],
      } },
      version: 1,
    }));
    await storage.removeItem(SETTINGS_KEY);

    expect(localStorage.getItem(SETTINGS_KEY)).not.toBeNull();
    expect(JSON.parse(localStorage.getItem("nova-api-secret-recovery-v1") ?? "{}").removeSettings).toBe(true);

    vi.resetModules();
    const { createApiSecretAwareStorage: createFreshStorage } = await import("./secure-storage");
    await expect(createFreshStorage().getItem(SETTINGS_KEY)).resolves.toBeNull();
    expect(keyring.has("nova.api.active")).toBe(false);
    expect(keyring.has("nova.api.profile.remove-recovery")).toBe(false);
    expect(localStorage.getItem("nova-api-secret-recovery-v1")).toBeNull();
  });

  it("removes a deleted profile secret during startup recovery after Keychain deletion failed", async () => {
    Object.defineProperty(window, "__TAURI_INTERNALS__", { value: {}, configurable: true });
    const keyring = new Map<string, string>();
    let failProfileDeleteOnce = false;
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      const account = String((args as { account?: string } | undefined)?.account ?? "");
      if (command === "set_app_secret") {
        keyring.set(account, String((args as { secret?: string }).secret));
        return undefined as never;
      }
      if (command === "get_app_secret") return (keyring.get(account) ?? null) as never;
      if (command === "delete_app_secret") {
        if (account === "nova.api.profile.removed-after-failure" && failProfileDeleteOnce) {
          failProfileDeleteOnce = false;
          throw new Error("Temporary Keychain deletion failure");
        }
        keyring.delete(account);
        return undefined as never;
      }
      throw new Error("Unexpected keyring command: " + command);
    });

    const storage = createApiSecretAwareStorage();
    await storage.setItem(SETTINGS_KEY, JSON.stringify({
      state: { ai: {
        apiKey: "still-active-secret",
        apiProfiles: [{ id: "removed-after-failure", name: "Old", apiKey: "obsolete-profile-secret" }],
      } },
      version: 1,
    }));
    failProfileDeleteOnce = true;
    await storage.setItem(SETTINGS_KEY, JSON.stringify({
      state: { ai: { apiKey: "still-active-secret", apiProfiles: [] } },
      version: 1,
    }));

    expect(keyring.get("nova.api.profile.removed-after-failure")).toBe("obsolete-profile-secret");
    expect(JSON.parse(localStorage.getItem("nova-api-secret-recovery-v1") ?? "{}").actions[
      "nova.api.profile.removed-after-failure"
    ]).toBe("delete");

    vi.resetModules();
    const { createApiSecretAwareStorage: createFreshStorage } = await import("./secure-storage");
    const hydrated = JSON.parse((await createFreshStorage().getItem(SETTINGS_KEY)) ?? "{}").state.ai;
    expect(hydrated.apiKey).toBe("still-active-secret");
    expect(hydrated.apiProfiles).toEqual([]);
    expect(keyring.has("nova.api.profile.removed-after-failure")).toBe(false);
    expect(localStorage.getItem("nova-api-secret-recovery-v1")).toBeNull();
  });

  it("does not throw when browser secret storage contains malformed JSON", async () => {
    localStorage.setItem(SECRET_KEY, "{not-json");
    const storage = createApiSecretAwareStorage();
    await expect(storage.setItem(SETTINGS_KEY, JSON.stringify({
      state: { ai: { apiKey: "", apiProfiles: [] } },
      version: 1,
    }))).resolves.toBeUndefined();
  });
});
