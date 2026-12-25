import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";

const BROWSER_SECRET_STORAGE_KEY = "nova-api-secrets-v1";
const API_SECRET_RECOVERY_STORAGE_KEY = "nova-api-secret-recovery-v1";
const ACTIVE_API_SECRET_ACCOUNT = "nova.api.active";
const KILO_OAUTH_SECRET_ACCOUNT = "nova.api.oauth.kilo";
const nativeSecretCache = new Map<string, string | null>();
type SecretStorageStatus = "checking" | "secure" | "browser" | "unavailable";

interface SecretStorageStatusState {
  status: SecretStorageStatus;
  setStatus: (status: SecretStorageStatus) => void;
}

export const useApiSecretStorageStatusStore =
  create<SecretStorageStatusState>((set) => ({
    status: isNativeDesktopHost() ? "checking" : "browser",
    setStatus: (status) => set({ status }),
  }));

export function isNativeDesktopHost(): boolean {
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) {
    return false;
  }
  const userAgent = typeof navigator === "undefined" ? "" : navigator.userAgent;
  return !/(Android|iPhone|iPad|iPod)/i.test(userAgent);
}

function profileAccount(profileId: string): string {
  return `nova.api.profile.${profileId}`;
}

function readBrowserSecrets(): Record<string, string> {
  if (typeof localStorage === "undefined") return {};
  try {
    const value = localStorage.getItem(BROWSER_SECRET_STORAGE_KEY);
    if (!value) return {};
    const parsed: unknown = JSON.parse(value);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter(
        ([key, secret]) => key.startsWith("nova.api.") && typeof secret === "string",
      ),
    );
  } catch {
    return {};
  }
}

async function getApiSecret(account: string): Promise<string | null> {
  if (isNativeDesktopHost()) {
    if (nativeSecretCache.has(account)) {
      return nativeSecretCache.get(account) ?? null;
    }
    const secret = await invoke<string | null>("get_app_secret", { account });
    // Do not cache a missing entry: a fresh install probe must not make a
    // later credential write/read look as if the Keychain had been checked.
    if (secret !== null) nativeSecretCache.set(account, secret);
    return secret;
  }
  return readBrowserSecrets()[account] ?? null;
}

async function setApiSecret(account: string, secret: string): Promise<void> {
  if (isNativeDesktopHost()) {
    if (nativeSecretCache.get(account) === secret) return;
    await invoke<void>("set_app_secret", { account, secret });
    nativeSecretCache.set(account, secret);
    return;
  }
  const secrets = readBrowserSecrets();
  secrets[account] = secret;
  localStorage.setItem(BROWSER_SECRET_STORAGE_KEY, JSON.stringify(secrets));
}

async function deleteApiSecret(account: string): Promise<void> {
  if (isNativeDesktopHost()) {
    const existing = await getApiSecret(account);
    if (existing !== null) {
      await invoke<void>("delete_app_secret", { account });
    }
    nativeSecretCache.set(account, null);
    return;
  }
  const secrets = readBrowserSecrets();
  if (!(account in secrets)) return;
  delete secrets[account];
  if (Object.keys(secrets).length === 0) {
    localStorage.removeItem(BROWSER_SECRET_STORAGE_KEY);
  } else {
    localStorage.setItem(BROWSER_SECRET_STORAGE_KEY, JSON.stringify(secrets));
  }
}

interface PersistedApiProfile {
  id?: string;
  apiKey?: string;
  [key: string]: unknown;
}

interface PersistedAISettings {
  apiKey?: string;
  apiProfiles?: PersistedApiProfile[];
  [key: string]: unknown;
}

interface PersistedSettingsEnvelope {
  state?: {
    ai?: PersistedAISettings;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

function parseEnvelope(value: string | null): PersistedSettingsEnvelope | null {
  if (!value) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed as PersistedSettingsEnvelope;
  } catch {
    return null;
  }
}

function profileIds(ai: PersistedAISettings | undefined): string[] {
  return Array.isArray(ai?.apiProfiles)
    ? ai.apiProfiles
        .map((profile) => profile.id)
        .filter((id): id is string => typeof id === "string" && id.length > 0)
    : [];
}

interface ApiSecretRecoveryMarker {
  settingsKey: string;
  removeSettings: boolean;
  actions: Record<string, "set" | "delete">;
}

function readApiSecretRecoveryMarker(): ApiSecretRecoveryMarker | null {
  try {
    const raw = localStorage.getItem(API_SECRET_RECOVERY_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const marker = parsed as Partial<ApiSecretRecoveryMarker>;
    if (typeof marker.settingsKey !== "string" || typeof marker.removeSettings !== "boolean" || !marker.actions || typeof marker.actions !== "object" || Array.isArray(marker.actions)) return null;
    const actions = Object.fromEntries(Object.entries(marker.actions).filter(([account, action]) => account.startsWith("nova.api.") && (action === "set" || action === "delete"))) as Record<string, "set" | "delete">;
    return { settingsKey: marker.settingsKey, removeSettings: marker.removeSettings, actions };
  } catch {
    return null;
  }
}

function persistApiSecretRecoveryMarker(settingsKey: string, actions: Record<string, "set" | "delete">, removeSettings = false): void {
  localStorage.setItem(API_SECRET_RECOVERY_STORAGE_KEY, JSON.stringify({ settingsKey, removeSettings, actions } satisfies ApiSecretRecoveryMarker));
}

function desiredSecretActions(nextAI: PersistedAISettings, previousAI: PersistedAISettings | undefined): Record<string, "set" | "delete"> {
  // Recovery markers may only perform deletions. Secret values are never
  // copied back into the settings JSON just to retry a Keychain write.
  const actions: Record<string, "set" | "delete"> = {};
  if (!(typeof nextAI.apiKey === "string" && nextAI.apiKey.length > 0)) {
    actions[ACTIVE_API_SECRET_ACCOUNT] = "delete";
  }
  const nextIds = new Set(profileIds(nextAI));
  for (const id of profileIds(previousAI)) {
    if (!nextIds.has(id)) actions[profileAccount(id)] = "delete";
  }
  for (const profile of Array.isArray(nextAI.apiProfiles) ? nextAI.apiProfiles : []) {
    if (typeof profile.id !== "string" || !profile.id) continue;
    if (!(typeof profile.apiKey === "string" && profile.apiKey.length > 0)) {
      actions[profileAccount(profile.id)] = "delete";
    }
  }
  return actions;
}
}

async function recoverPendingApiSecretSync(settingsKey: string, ai: PersistedAISettings): Promise<boolean> {
  const marker = readApiSecretRecoveryMarker();
  if (!marker || marker.settingsKey !== settingsKey) return false;
  if (marker.removeSettings) {
    for (const account of Object.keys(marker.actions)) await deleteApiSecret(account);
    localStorage.removeItem(settingsKey);
    localStorage.removeItem(API_SECRET_RECOVERY_STORAGE_KEY);
    return true;
  }
  const profiles = Array.isArray(ai.apiProfiles) ? ai.apiProfiles : [];
  for (const [account, action] of Object.entries(marker.actions)) {
    if (action === "delete") {
      await deleteApiSecret(account);
      continue;
    }
    const secret = account === ACTIVE_API_SECRET_ACCOUNT ? ai.apiKey : profiles.find((profile) => profileAccount(String(profile.id ?? "")) === account)?.apiKey;
    if (typeof secret !== "string" || secret.length === 0) throw new Error("Cannot recover missing API secret for " + account);
    await setApiSecret(account, secret);
  }
  localStorage.removeItem(API_SECRET_RECOVERY_STORAGE_KEY);
  return false;
}

function stripApiSecrets(ai: PersistedAISettings): PersistedAISettings {
  const apiProfiles = Array.isArray(ai.apiProfiles)
    ? ai.apiProfiles.map((profile) => {
        const { apiKey: _apiKey, ...safeProfile } = profile;
        return safeProfile;
      })
    : ai.apiProfiles;
  return { ...ai, apiKey: "", apiProfiles };
}

async function hydrateApiSecrets(ai: PersistedAISettings): Promise<PersistedAISettings> {
  const profiles = Array.isArray(ai.apiProfiles) ? ai.apiProfiles : [];
  const accounts = [
    ACTIVE_API_SECRET_ACCOUNT,
    ...profiles.map((profile) => profileAccount(String(profile.id ?? ""))),
  ];
  const storedSecrets = await Promise.all(accounts.map(getApiSecret));
  const legacySecrets = [
    typeof ai.apiKey === "string" ? ai.apiKey : "",
    ...profiles.map((profile) =>
      typeof profile.apiKey === "string" ? profile.apiKey : "",
    ),
  ];
  // A non-empty legacy value means the previous Keychain write did not
  // complete and the full settings value was deliberately retained as the
  // recovery copy. Prefer that value, then retry synchronizing it to Keychain.
  const resolvedSecrets = storedSecrets.map(
    (stored, index) => legacySecrets[index] || stored || "",
  );

  for (let index = 0; index < accounts.length; index += 1) {
    const legacySecret = legacySecrets[index];
    if (legacySecret && storedSecrets[index] !== legacySecret) {
      await setApiSecret(accounts[index], legacySecret);
    }
  }

  return {
    ...ai,
    apiKey: resolvedSecrets[0] ?? "",
    apiProfiles: profiles.map((profile, index) => ({
      ...profile,
      apiKey: resolvedSecrets[index + 1] ?? "",
    })),
  };
}

async function syncApiSecrets(
  nextAI: PersistedAISettings,
  previousAI: PersistedAISettings | undefined,
): Promise<void> {
  const nextProfiles = Array.isArray(nextAI.apiProfiles) ? nextAI.apiProfiles : [];
  const affectedAccounts = [
    ACTIVE_API_SECRET_ACCOUNT,
    ...new Set([
      ...profileIds(previousAI),
      ...profileIds(nextAI),
    ]).values(),
  ];
  const previousSecrets = await Promise.all(affectedAccounts.map(getApiSecret));

  try {
    if (typeof nextAI.apiKey === "string" && nextAI.apiKey.length > 0) {
      await setApiSecret(ACTIVE_API_SECRET_ACCOUNT, nextAI.apiKey);
    } else {
      await deleteApiSecret(ACTIVE_API_SECRET_ACCOUNT);
    }

    for (const profile of nextProfiles) {
      const id = typeof profile.id === "string" ? profile.id : "";
      if (!id) continue;
      if (typeof profile.apiKey === "string" && profile.apiKey.length > 0) {
        await setApiSecret(profileAccount(id), profile.apiKey);
      } else {
        await deleteApiSecret(profileAccount(id));
      }
    }

    const nextIds = new Set(profileIds(nextAI));
    for (const id of profileIds(previousAI)) {
      if (!nextIds.has(id)) await deleteApiSecret(profileAccount(id));
    }
  } catch (writeError) {
    const rollbackFailures: string[] = [];
    for (let index = 0; index < affectedAccounts.length; index += 1) {
      const account = affectedAccounts[index];
      const previousSecret = previousSecrets[index];
      try {
        if (previousSecret === null) {
          await deleteApiSecret(account);
        } else {
          await setApiSecret(account, previousSecret);
        }
      } catch (rollbackError) {
        rollbackFailures.push(
          `${account}: ${rollbackError instanceof Error ? rollbackError.message : String(rollbackError)}`,
        );
      }
    }

    const originalMessage =
      writeError instanceof Error ? writeError.message : String(writeError);
    if (rollbackFailures.length > 0) {
      throw new Error(
        `API secret update failed: ${originalMessage}. Rollback also failed for: ${rollbackFailures.join("; ")}`,
      );
    }
    throw writeError;
  }
}

function setStorageStatus(status: SecretStorageStatus): void {
  useApiSecretStorageStatusStore.getState().setStatus(status);
}

/** Read the serialized Kilo OAuth bundle from macOS Keychain. Never uses browser storage. */
export async function getKiloOAuthSecret(): Promise<string | null> {
  if (!isNativeDesktopHost()) return null;
  const secret = await getApiSecret(KILO_OAUTH_SECRET_ACCOUNT);
  setStorageStatus("secure");
  return secret;
}

/** Store a complete rotating Kilo OAuth bundle and verify the OS Keychain round-trip. */
export async function saveKiloOAuthSecret(secret: string): Promise<void> {
  if (!isNativeDesktopHost()) {
    throw new Error("Kilo OAuth credentials can only be stored in the macOS Keychain.");
  }
  const normalized = secret.trim();
  if (!normalized) throw new Error("Kilo OAuth credential bundle cannot be empty.");
  await setApiSecret(KILO_OAUTH_SECRET_ACCOUNT, normalized);
  nativeSecretCache.delete(KILO_OAUTH_SECRET_ACCOUNT);
  const stored = await getApiSecret(KILO_OAUTH_SECRET_ACCOUNT);
  if (stored !== normalized) {
    throw new Error("Kilo OAuth credentials could not be verified in macOS Keychain.");
  }
  setStorageStatus("secure");
}

/** Remove the Kilo OAuth bundle from macOS Keychain and verify deletion. */
export async function deleteKiloOAuthSecret(): Promise<void> {
  if (!isNativeDesktopHost()) return;
  await deleteApiSecret(KILO_OAUTH_SECRET_ACCOUNT);
  nativeSecretCache.delete(KILO_OAUTH_SECRET_ACCOUNT);
  const stored = await getApiSecret(KILO_OAUTH_SECRET_ACCOUNT);
  if (stored !== null) {
    throw new Error("Kilo OAuth credentials could not be removed from macOS Keychain.");
  }
  setStorageStatus("secure");
}

/** Writes the active API credential and verifies it can be read back. */
export async function saveActiveApiSecret(secret: string): Promise<SecretStorageStatus> {
  const normalized = secret.trim();
  if (normalized) {
    await setApiSecret(ACTIVE_API_SECRET_ACCOUNT, normalized);
  } else {
    await deleteApiSecret(ACTIVE_API_SECRET_ACCOUNT);
  }
  // Bypass the in-memory cache so native verification reads the OS key store.
  nativeSecretCache.delete(ACTIVE_API_SECRET_ACCOUNT);
  const stored = await getApiSecret(ACTIVE_API_SECRET_ACCOUNT);
  if (stored !== (normalized || null)) {
    throw new Error(normalized ? "API key verification failed after saving." : "API key could not be cleared.");
  }
  const status: SecretStorageStatus = isNativeDesktopHost() ? "secure" : "browser";
  setStorageStatus(status);
  return status;
}

export function createApiSecretAwareStorage() {
  return {
    getItem: async (name: string): Promise<string | null> => {
      const raw = localStorage.getItem(name);
      const envelope = parseEnvelope(raw);
      const ai = envelope?.state?.ai;

      if (!raw || !envelope || !ai) {
        if (isNativeDesktopHost()) {
          try {
            await getApiSecret(ACTIVE_API_SECRET_ACCOUNT);
            setStorageStatus("secure");
          } catch {
            setStorageStatus("unavailable");
          }
        } else {
          setStorageStatus("browser");
        }
        return raw;
      }

      try {
        const settingsWereRemoved = await recoverPendingApiSecretSync(name, ai);
        if (settingsWereRemoved) {
          setStorageStatus(isNativeDesktopHost() ? "secure" : "browser");
          return null;
        }
        const hydratedAI = await hydrateApiSecrets(ai);
        const sanitizedEnvelope: PersistedSettingsEnvelope = {
          ...envelope,
          state: {
            ...envelope.state,
            ai: stripApiSecrets(hydratedAI),
          },
        };
        localStorage.setItem(name, JSON.stringify(sanitizedEnvelope));
        setStorageStatus(isNativeDesktopHost() ? "secure" : "browser");
        return JSON.stringify({
          ...envelope,
          state: { ...envelope.state, ai: hydratedAI },
        });
      } catch {
        setStorageStatus(isNativeDesktopHost() ? "unavailable" : "browser");
        if (isNativeDesktopHost()) {
          // Keep the legacy credential in the hydrated app state for this
          // session, but remove its persisted plaintext copy. If Keychain is
          // still unavailable after restart, the user will need to reconnect.
          try {
            localStorage.setItem(name, JSON.stringify({
              ...envelope,
              state: {
                ...envelope.state,
                ai: stripApiSecrets(ai),
              },
            }));
          } catch {
            // Do not hide the original Keychain failure behind a storage error.
          }
          if (readApiSecretRecoveryMarker()?.settingsKey === name &&
              !readApiSecretRecoveryMarker()?.removeSettings) {
            localStorage.removeItem(API_SECRET_RECOVERY_STORAGE_KEY);
          }
          if (readApiSecretRecoveryMarker()?.settingsKey === name &&
              readApiSecretRecoveryMarker()?.removeSettings) {
            return null;
          }
        }
        return raw;
      }
    },

    setItem: async (name: string, value: string): Promise<void> => {
      const nextEnvelope = parseEnvelope(value);
      const nextAI = nextEnvelope?.state?.ai;
      if (!nextEnvelope || !nextAI) {
        localStorage.setItem(name, value);
        return;
      }

      const previousAI = parseEnvelope(localStorage.getItem(name))?.state?.ai;
      try {
        await syncApiSecrets(nextAI, previousAI);
        setStorageStatus(isNativeDesktopHost() ? "secure" : "browser");
      } catch {
        const cleanupActions = desiredSecretActions(nextAI, previousAI);
        if (Object.keys(cleanupActions).length > 0) {
          try {
            persistApiSecretRecoveryMarker(name, cleanupActions);
          } catch {
            // Keychain items remain protected by the OS even if cleanup cannot be queued.
          }
        } else if (readApiSecretRecoveryMarker()?.settingsKey === name) {
          localStorage.removeItem(API_SECRET_RECOVERY_STORAGE_KEY);
        }
        setStorageStatus(isNativeDesktopHost() ? "unavailable" : "browser");
        // Never downgrade to plaintext settings storage. The new settings stay
        // active in memory, while persisted metadata contains no credentials.
        const safeEnvelope: PersistedSettingsEnvelope = {
          ...nextEnvelope,
          state: {
            ...nextEnvelope.state,
            ai: stripApiSecrets(nextAI),
          },
        };
        localStorage.setItem(name, JSON.stringify(safeEnvelope));
        return;
      }

      if (readApiSecretRecoveryMarker()?.settingsKey === name) {
        localStorage.removeItem(API_SECRET_RECOVERY_STORAGE_KEY);
      }
      const sanitizedEnvelope: PersistedSettingsEnvelope = {
        ...nextEnvelope,
        state: {
          ...nextEnvelope.state,
          ai: stripApiSecrets(nextAI),
        },
      };
      localStorage.setItem(name, JSON.stringify(sanitizedEnvelope));
    },

    removeItem: async (name: string): Promise<void> => {
      const previousAI = parseEnvelope(localStorage.getItem(name))?.state?.ai;
      const accounts = [
        ACTIVE_API_SECRET_ACCOUNT,
        ...profileIds(previousAI).map(profileAccount),
      ];
      try {
        // Read every secret before deleting anything so a failed keyring read
        // cannot leave settings without the credentials needed to restore them.
        const secrets = await Promise.all(accounts.map(getApiSecret));
        try {
          for (const account of accounts) {
            await deleteApiSecret(account);
          }
        } catch (error) {
          // Keyring deletion is not transactional. Restore the snapshot if a
          // later delete fails, and retain settings as the last recovery path.
          await Promise.all(
            accounts.map(async (account, index) => {
              const secret = secrets[index];
              if (secret !== null) await setApiSecret(account, secret);
            }),
          );
          throw error;
        }
        setStorageStatus(isNativeDesktopHost() ? "secure" : "browser");
      } catch {
        try {
          persistApiSecretRecoveryMarker(name, Object.fromEntries(accounts.map((account) => [account, "delete" as const])), true);
        } catch {
          // Keep non-secret settings only if even the recovery marker cannot be saved.
        }
        setStorageStatus(isNativeDesktopHost() ? "unavailable" : "browser");
        const currentEnvelope = parseEnvelope(localStorage.getItem(name));
        const currentAI = currentEnvelope?.state?.ai ?? previousAI;
        if (currentEnvelope && currentAI) {
          try {
            localStorage.setItem(name, JSON.stringify({
              ...currentEnvelope,
              state: {
                ...currentEnvelope.state,
                ai: stripApiSecrets(currentAI),
              },
            }));
          } catch {
            // A failed cleanup must not replace the original storage error.
          }
        }
        return;
      }
      if (readApiSecretRecoveryMarker()?.settingsKey === name) {
        localStorage.removeItem(API_SECRET_RECOVERY_STORAGE_KEY);
      }
      localStorage.removeItem(name);
    },
  };
}
