import { invoke } from "@tauri-apps/api/core";
import { isNativeDesktopHost } from "../../lib/secure-storage";

const ACCOUNT_PREFIX = "nova.mcp.server.";

interface McpCredentialBundle {
  headers?: Record<string, string>;
  env?: Record<string, string>;
  oauth?: {
    clientSecret?: string;
    tokens?: unknown;
    registeredClientSecret?: string;
    pendingAuthorization?: unknown;
  };
}

interface PersistedEnvelope {
  state?: {
    servers?: Record<string, Record<string, unknown>>;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface AsyncStringStorage {
  getItem(name: string): Promise<string | null>;
  setItem(name: string, value: string): Promise<void>;
  removeItem(name: string): Promise<void>;
}

export interface McpSecretStorageOptions {
  isNative?: () => boolean;
  getSecret?: (account: string) => Promise<string | null>;
  setSecret?: (account: string, value: string) => Promise<void>;
  deleteSecret?: (account: string) => Promise<void>;
}

const defaultOptions: Required<McpSecretStorageOptions> = {
  isNative: isNativeDesktopHost,
  getSecret: (account) =>
    invoke<string | null>("get_app_secret", { account }),
  setSecret: (account, value) =>
    invoke<void>("set_app_secret", { account, secret: value }),
  deleteSecret: (account) =>
    invoke<void>("delete_app_secret", { account }),
};

function accountFor(serverId: string): string {
  return `${ACCOUNT_PREFIX}${serverId}`;
}

function parseEnvelope(raw: string): PersistedEnvelope | null {
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    return value as PersistedEnvelope;
  } catch {
    return null;
  }
}

function extractCredentials(server: Record<string, unknown>): {
  safe: Record<string, unknown>;
  credentials: McpCredentialBundle;
} {
  const safe = { ...server };
  const credentials: McpCredentialBundle = {};
  if (server.headers && typeof server.headers === "object" && !Array.isArray(server.headers)) {
    credentials.headers = server.headers as Record<string, string>;
    delete safe.headers;
  }
  if (server.env && typeof server.env === "object" && !Array.isArray(server.env)) {
    credentials.env = server.env as Record<string, string>;
    delete safe.env;
  }
  const oauth = server.oauth;
  if (oauth && typeof oauth === "object" && !Array.isArray(oauth)) {
    const oauthValue = { ...(oauth as Record<string, unknown>) };
    const secretFields: McpCredentialBundle["oauth"] = {};
    if (typeof oauthValue.clientSecret === "string" && oauthValue.clientSecret) {
      secretFields.clientSecret = oauthValue.clientSecret;
      delete oauthValue.clientSecret;
    }
    if (oauthValue.tokens !== undefined) {
      secretFields.tokens = oauthValue.tokens;
      delete oauthValue.tokens;
    }
    if (oauthValue.pendingAuthorization !== undefined) {
      secretFields.pendingAuthorization = oauthValue.pendingAuthorization;
      delete oauthValue.pendingAuthorization;
    }
    const registered = oauthValue.registeredClient;
    if (registered && typeof registered === "object" && !Array.isArray(registered)) {
      const registeredValue = { ...(registered as Record<string, unknown>) };
      if (typeof registeredValue.clientSecret === "string" && registeredValue.clientSecret) {
        secretFields.registeredClientSecret = registeredValue.clientSecret;
        delete registeredValue.clientSecret;
      }
      oauthValue.registeredClient = registeredValue;
    }
    if (Object.keys(secretFields).length > 0) credentials.oauth = secretFields;
    safe.oauth = oauthValue;
  }
  return { safe, credentials };
}

function mergeCredentials(
  server: Record<string, unknown>,
  credentials: McpCredentialBundle,
): Record<string, unknown> {
  const result = { ...server };
  if (credentials.headers) result.headers = credentials.headers;
  if (credentials.env) result.env = credentials.env;
  if (credentials.oauth) {
    const oauth = { ...((server.oauth as Record<string, unknown> | undefined) ?? {}) };
    if (credentials.oauth.clientSecret) oauth.clientSecret = credentials.oauth.clientSecret;
    if (credentials.oauth.tokens !== undefined) oauth.tokens = credentials.oauth.tokens;
    if (credentials.oauth.pendingAuthorization !== undefined) {
      oauth.pendingAuthorization = credentials.oauth.pendingAuthorization;
    }
    if (credentials.oauth.registeredClientSecret) {
      oauth.registeredClient = {
        ...((oauth.registeredClient as Record<string, unknown> | undefined) ?? {}),
        clientSecret: credentials.oauth.registeredClientSecret,
      };
    }
    result.oauth = oauth;
  }
  return result;
}

function hasCredentials(bundle: McpCredentialBundle): boolean {
  return Boolean(
    (bundle.headers && Object.keys(bundle.headers).length) ||
    (bundle.env && Object.keys(bundle.env).length) ||
    (bundle.oauth && Object.keys(bundle.oauth).length),
  );
}

/**
 * Moves remote headers, OAuth tokens/client secrets, and stdio environment
 * values into the OS credential store on desktop. If Keychain is unavailable,
 * the original persisted value is retained as a recovery copy rather than
 * silently discarding credentials.
 */
export function createMcpSecretAwareStorage(
  storage: AsyncStringStorage,
  overrides: McpSecretStorageOptions = {},
): AsyncStringStorage {
  const options = { ...defaultOptions, ...overrides };
  // Zustand may issue overlapping async persist writes. Serialize the complete
  // read/migrate/write/delete transaction so an older snapshot cannot win a race.
  let queue: Promise<void> = Promise.resolve();
  const serialize = <T>(operation: () => Promise<T>): Promise<T> => {
    const result = queue.then(operation, operation);
    queue = result.then(() => undefined, () => undefined);
    return result;
  };
  const inner: AsyncStringStorage = {
    getItem: async (name) => {
      const raw = await storage.getItem(name);
      if (!raw || !options.isNative()) return raw;
      const envelope = parseEnvelope(raw);
      const servers = envelope?.state?.servers;
      if (!envelope || !servers || typeof servers !== "object") return raw;
      try {
        const hydrated: Record<string, Record<string, unknown>> = {};
        const clearedIds = new Set(
          Array.isArray(envelope.state?.__novaClearedMcpCredentialIds)
            ? envelope.state.__novaClearedMcpCredentialIds.filter(
                (id): id is string => typeof id === "string",
              )
            : [],
        );
        let migrated = false;
        for (const [id, server] of Object.entries(servers)) {
          const account = accountFor(id);
          const credentialsCleared =
            server.__novaCredentialsCleared === true || clearedIds.has(id);
          const stored = credentialsCleared ? null : await options.getSecret(account);
          const legacy = extractCredentials(server);
          const safeServer = { ...legacy.safe };
          delete safeServer.__novaCredentialsCleared;
          let bundle = stored ? JSON.parse(stored) as McpCredentialBundle : {};
          if (hasCredentials(legacy.credentials)) {
            bundle = legacy.credentials;
            await options.setSecret(account, JSON.stringify(bundle));
            migrated = true;
          }
          hydrated[id] = mergeCredentials(safeServer, bundle);
        }
        if (migrated) {
          const sanitized = {
            ...envelope,
            state: {
              ...envelope.state,
              servers: Object.fromEntries(
                Object.entries(servers).map(([id, server]) => [id, extractCredentials(server).safe]),
              ),
            },
          };
          await storage.setItem(name, JSON.stringify(sanitized));
        }
        return JSON.stringify({
          ...envelope,
          state: { ...envelope.state, servers: hydrated },
        });
      } catch {
        return raw;
      }
    },
    setItem: async (name, value) => {
      if (!options.isNative()) return storage.setItem(name, value);
      const envelope = parseEnvelope(value);
      const servers = envelope?.state?.servers;
      if (!envelope || !servers || typeof servers !== "object") {
        return storage.setItem(name, value);
      }
      try {
        const previousEnvelope = parseEnvelope((await storage.getItem(name)) ?? "");
        const previousServers = previousEnvelope?.state?.servers ?? {};
        const clearedIds = new Set(
          Array.isArray(previousEnvelope?.state?.__novaClearedMcpCredentialIds)
            ? previousEnvelope.state.__novaClearedMcpCredentialIds.filter(
                (id): id is string => typeof id === "string",
              )
            : [],
        );
        // Retire removed IDs before writing the new snapshot. If Keychain refuses
        // deletion, persist a tombstone so a later server reusing that ID cannot
        // inherit the removed server's credentials.
        for (const id of Object.keys(previousServers)) {
          if (Object.prototype.hasOwnProperty.call(servers, id)) continue;
          try {
            await options.deleteSecret(accountFor(id));
            clearedIds.delete(id);
          } catch {
            clearedIds.add(id);
          }
        }
        const sanitized: Record<string, Record<string, unknown>> = {};
        for (const [id, server] of Object.entries(servers)) {
          const { safe, credentials } = extractCredentials(server);
          const account = accountFor(id);
          if (hasCredentials(credentials)) {
            await options.setSecret(account, JSON.stringify(credentials));
            delete safe.__novaCredentialsCleared;
            clearedIds.delete(id);
          } else {
            try {
              await options.deleteSecret(account);
              delete safe.__novaCredentialsCleared;
              clearedIds.delete(id);
            } catch {
              // A tombstone prevents a stale Keychain entry from being restored.
              safe.__novaCredentialsCleared = true;
            }
          }
          sanitized[id] = safe;
        }
        const state = { ...envelope.state, servers: sanitized } as Record<string, unknown>;
        if (clearedIds.size > 0) {
          state.__novaClearedMcpCredentialIds = [...clearedIds];
        } else {
          delete state.__novaClearedMcpCredentialIds;
        }
        await storage.setItem(name, JSON.stringify({ ...envelope, state }));
      } catch {
        // Preserve the only recoverable copy if Keychain writes fail, while
        // carrying forward tombstones for removed server IDs.
        const fallbackState = { ...envelope.state } as Record<string, unknown>;
        const previousEnvelope = parseEnvelope((await storage.getItem(name)) ?? "");
        const previousServers = previousEnvelope?.state?.servers ?? {};
        const tombstones = new Set(
          Array.isArray(previousEnvelope?.state?.__novaClearedMcpCredentialIds)
            ? previousEnvelope.state.__novaClearedMcpCredentialIds.filter(
                (id): id is string => typeof id === "string",
              )
            : [],
        );
        for (const id of Object.keys(previousServers)) {
          if (!Object.prototype.hasOwnProperty.call(servers, id)) tombstones.add(id);
        }
        if (tombstones.size > 0) {
          fallbackState.__novaClearedMcpCredentialIds = [...tombstones];
        }
        await storage.setItem(name, JSON.stringify({ ...envelope, state: fallbackState }));
      }
    },
    removeItem: async (name) => {
      if (options.isNative()) {
        const raw = await storage.getItem(name);
        const servers = parseEnvelope(raw ?? "")?.state?.servers ?? {};
        const prior = parseEnvelope(raw ?? "");
        const clearedIds = new Set(
          Array.isArray(prior?.state?.__novaClearedMcpCredentialIds)
            ? prior.state.__novaClearedMcpCredentialIds.filter(
                (id): id is string => typeof id === "string",
              )
            : [],
        );
        for (const id of Object.keys(servers)) {
          try {
            await options.deleteSecret(accountFor(id));
            clearedIds.delete(id);
          } catch {
            clearedIds.add(id);
          }
        }
        if (clearedIds.size > 0) {
          // Keep an empty, secret-free envelope as a durable cleanup journal.
          await storage.setItem(name, JSON.stringify({
            state: { servers: {}, __novaClearedMcpCredentialIds: [...clearedIds] },
            version: 3,
          }));
          return;
        }
      }
      await storage.removeItem(name);
    },
  };
  return {
    getItem: (name) => serialize(() => inner.getItem(name)),
    setItem: (name, value) => serialize(() => inner.setItem(name, value)),
    removeItem: (name) => serialize(() => inner.removeItem(name)),
  };
}
