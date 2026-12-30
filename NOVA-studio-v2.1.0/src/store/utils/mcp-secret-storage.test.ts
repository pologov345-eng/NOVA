import { describe, expect, it, vi } from "vitest";
import {
  createMcpSecretAwareStorage,
  type AsyncStringStorage,
} from "./mcp-secret-storage";

function createMemoryStorage(): AsyncStringStorage & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    getItem: async (key) => values.get(key) ?? null,
    setItem: async (key, value) => { values.set(key, value); },
    removeItem: async (key) => { values.delete(key); },
  };
}

function createHarness() {
  const storage = createMemoryStorage();
  const secrets = new Map<string, string>();
  const getSecret = vi.fn(async (account: string) => secrets.get(account) ?? null);
  const setSecret = vi.fn(async (account: string, value: string) => { secrets.set(account, value); });
  const deleteSecret = vi.fn(async (account: string) => { secrets.delete(account); });
  const secure = createMcpSecretAwareStorage(storage, {
    isNative: () => true,
    getSecret,
    setSecret,
    deleteSecret,
  });
  return { storage, secrets, secure, getSecret, setSecret, deleteSecret };
}

const sample = {
  state: {
    globalEnabled: true,
    servers: {
      github: {
        id: "github",
        name: "GitHub",
        headers: { Authorization: "Bearer ghp-sensitive" },
        oauth: {
          type: "authorization-code",
          clientId: "public-client-id",
          clientSecret: "oauth-sensitive",
          tokens: { accessToken: "access-sensitive", refreshToken: "refresh-sensitive" },
          pendingAuthorization: { state: "state-sensitive", codeVerifier: "verifier-sensitive", createdAt: 123 },
          registeredClient: { clientId: "registered-id", clientSecret: "registered-sensitive" },
        },
        env: { API_TOKEN: "stdio-sensitive", MODE: "safe" },
        url: "https://api.example.test/mcp",
      },
    },
  },
  version: 3,
};

describe("MCP credential storage", () => {
  it("keeps credentials out of desktop config and restores them from the OS store", async () => {
    const { storage, secrets, secure } = createHarness();
    await secure.setItem("mcp", JSON.stringify(sample));

    const persisted = storage.values.get("mcp")!;
    expect(persisted).not.toContain("ghp-sensitive");
    expect(persisted).not.toContain("oauth-sensitive");
    expect(persisted).not.toContain("access-sensitive");
    expect(persisted).not.toContain("refresh-sensitive");
    expect(persisted).not.toContain("verifier-sensitive");
    expect(persisted).not.toContain("registered-sensitive");
    expect(persisted).not.toContain("stdio-sensitive");
    expect(secrets.has("nova.mcp.server.github")).toBe(true);

    const restored = JSON.parse((await secure.getItem("mcp"))!) as typeof sample;
    expect(restored.state.servers.github.headers.Authorization).toBe("Bearer ghp-sensitive");
    expect(restored.state.servers.github.oauth.clientSecret).toBe("oauth-sensitive");
    expect(restored.state.servers.github.oauth.tokens.accessToken).toBe("access-sensitive");
    expect(restored.state.servers.github.oauth.pendingAuthorization.codeVerifier).toBe("verifier-sensitive");
    expect(restored.state.servers.github.env.API_TOKEN).toBe("stdio-sensitive");
    expect(restored.state.servers.github.oauth.clientId).toBe("public-client-id");
  });

  it("migrates existing plaintext MCP credentials into the OS store on first read", async () => {
    const { storage, secrets, secure } = createHarness();
    storage.values.set("mcp", JSON.stringify(sample));

    const restored = JSON.parse((await secure.getItem("mcp"))!) as typeof sample;
    expect(restored.state.servers.github.headers.Authorization).toBe("Bearer ghp-sensitive");
    expect(secrets.has("nova.mcp.server.github")).toBe(true);
    expect(storage.values.get("mcp")).not.toContain("ghp-sensitive");
  });

  it("retains the original configuration if Keychain writes fail", async () => {
    const storage = createMemoryStorage();
    const secure = createMcpSecretAwareStorage(storage, {
      isNative: () => true,
      getSecret: async () => null,
      setSecret: async () => { throw new Error("Keychain unavailable"); },
      deleteSecret: async () => {},
    });
    const raw = JSON.stringify(sample);
    await secure.setItem("mcp", raw);
    expect(storage.values.get("mcp")).toBe(raw);
  });

  it("does not restore stale Keychain credentials when clearing them fails", async () => {
    const { storage, secrets, secure, deleteSecret } = createHarness();
    await secure.setItem("mcp", JSON.stringify(sample));
    deleteSecret.mockRejectedValueOnce(new Error("Keychain unavailable"));

    const cleared = {
      state: {
        globalEnabled: true,
        servers: {
          github: {
            id: "github",
            name: "GitHub",
            url: "https://api.example.test/mcp",
            oauth: { type: "authorization-code", clientId: "public-client-id" },
          },
        },
      },
      version: 3,
    };
    await secure.setItem("mcp", JSON.stringify(cleared));

    const persisted = storage.values.get("mcp")!;
    expect(persisted).toContain("__novaCredentialsCleared");
    expect(secrets.has("nova.mcp.server.github")).toBe(true);

    const restored = JSON.parse((await secure.getItem("mcp"))!) as {
      state: {
        servers: Record<string, {
          headers?: Record<string, string>;
          oauth?: Record<string, unknown>;
        }>;
      };
    };
    expect(restored.state.servers.github.headers).toBeUndefined();
    expect(restored.state.servers.github.oauth?.clientSecret).toBeUndefined();
    expect(restored.state.servers.github.oauth?.tokens).toBeUndefined();
  });

  it("does not restore credentials when a removed server ID is reused after Keychain deletion fails", async () => {
    const { secrets, secure, deleteSecret } = createHarness();
    await secure.setItem("mcp", JSON.stringify(sample));
    deleteSecret.mockRejectedValueOnce(new Error("Keychain unavailable"));
    await secure.setItem("mcp", JSON.stringify({
      state: { globalEnabled: true, servers: {} },
      version: 3,
    }));

    const cleanupJournal = JSON.parse((await secure.getItem("mcp"))!) as {
      state: { __novaClearedMcpCredentialIds?: string[] };
    };
    expect(cleanupJournal.state.__novaClearedMcpCredentialIds).toContain("github");
    expect(secrets.has("nova.mcp.server.github")).toBe(true);

    deleteSecret.mockRejectedValueOnce(new Error("Keychain unavailable"));
    await secure.setItem("mcp", JSON.stringify({
      state: {
        globalEnabled: true,
        servers: { github: { id: "github", name: "New GitHub", url: "https://new.example.test/mcp" } },
      },
      version: 3,
    }));
    const restored = JSON.parse((await secure.getItem("mcp"))!) as typeof sample;
    expect(restored.state.servers.github.headers).toBeUndefined();
  });

  it("keeps a cleanup journal when removing the store cannot clear Keychain", async () => {
    const { storage, secrets, secure, deleteSecret } = createHarness();
    await secure.setItem("mcp", JSON.stringify(sample));
    deleteSecret.mockRejectedValueOnce(new Error("Keychain unavailable"));
    await secure.removeItem("mcp");

    expect(secrets.has("nova.mcp.server.github")).toBe(true);
    const journal = JSON.parse(storage.values.get("mcp")!) as {
      state: { servers: Record<string, unknown>; __novaClearedMcpCredentialIds: string[] };
    };
    expect(journal.state.servers).toEqual({});
    expect(journal.state.__novaClearedMcpCredentialIds).toContain("github");

    deleteSecret.mockRejectedValueOnce(new Error("Keychain unavailable"));
    await secure.setItem("mcp", JSON.stringify({
      state: {
        globalEnabled: true,
        servers: { github: { id: "github", name: "Replacement", url: "https://replacement.example.test/mcp" } },
      },
      version: 3,
    }));
    const restored = JSON.parse((await secure.getItem("mcp"))!) as typeof sample;
    expect(restored.state.servers.github.headers).toBeUndefined();
  });

  it("does not alter browser storage", async () => {
    const storage = createMemoryStorage();
    const secure = createMcpSecretAwareStorage(storage, { isNative: () => false });
    const raw = JSON.stringify(sample);
    await secure.setItem("mcp", raw);
    expect(storage.values.get("mcp")).toBe(raw);
    expect(await secure.getItem("mcp")).toBe(raw);
  });

  it("deletes Keychain credentials when a server is removed from the store", async () => {
    const { secrets, secure } = createHarness();
    await secure.setItem("mcp", JSON.stringify(sample));
    expect(secrets.has("nova.mcp.server.github")).toBe(true);

    await secure.setItem("mcp", JSON.stringify({
      state: { globalEnabled: true, servers: {} },
      version: 3,
    }));
    expect(secrets.has("nova.mcp.server.github")).toBe(false);
  });


  it("serializes overlapping writes so the newest server snapshot wins", async () => {
    const storage = createMemoryStorage();
    const secrets = new Map<string, string>();
    let releaseFirst: (() => void) | undefined;
    let firstWriteStarted: (() => void) | undefined;
    const firstStarted = new Promise<void>((resolve) => { firstWriteStarted = resolve; });
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    let writes = 0;
    const secure = createMcpSecretAwareStorage(storage, {
      isNative: () => true,
      getSecret: async (account) => secrets.get(account) ?? null,
      setSecret: async (account, value) => {
        writes += 1;
        if (writes === 1) {
          firstWriteStarted?.();
          await firstGate;
        }
        secrets.set(account, value);
      },
      deleteSecret: async (account) => { secrets.delete(account); },
    });
    const older = {
      state: { servers: { github: { id: "github", url: "https://old.example", headers: { Authorization: "Bearer old" } } } },
      version: 3,
    };
    const newer = {
      state: { servers: { github: { id: "github", url: "https://new.example", headers: { Authorization: "Bearer new" } } } },
      version: 3,
    };

    const first = secure.setItem("mcp", JSON.stringify(older));
    await firstStarted;
    const second = secure.setItem("mcp", JSON.stringify(newer));
    releaseFirst?.();
    await Promise.all([first, second]);

    const persisted = JSON.parse(storage.values.get("mcp")!);
    expect(persisted.state.servers.github.url).toBe("https://new.example");
    expect(persisted.state.servers.github.headers).toBeUndefined();
    expect(JSON.parse(secrets.get("nova.mcp.server.github")!).headers.Authorization).toBe("Bearer new");
  });

  it("removes server credentials when the persisted MCP store is removed", async () => {
    const { storage, secrets, secure } = createHarness();
    await secure.setItem("mcp", JSON.stringify(sample));
    await secure.removeItem("mcp");
    expect(secrets.has("nova.mcp.server.github")).toBe(false);
    expect(storage.values.has("mcp")).toBe(false);
  });
});
