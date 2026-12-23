import { describe, expect, it, vi } from "vitest";
import {
  connectKiloOAuth,
  createKiloOAuthTokenManager,
  disconnectKiloOAuth,
  type KiloOAuthCredentials,
  type KiloOAuthDependencies,
} from "./kilo-oauth";

const CLIENT_ID = "https://uts.kiloapps.io/oauth/dcr/00000000-0000-4000-8000-000000000001";
const ACCESS_TOKEN = "kilo-access-token-created-for-tests-123456";
const REFRESH_TOKEN = "kilo-refresh-token-created-for-tests-123456";

function createLoopback() {
  let resolveCallback!: (params: URLSearchParams) => void;
  const callback = new Promise<URLSearchParams>((resolve) => {
    resolveCallback = resolve;
  });
  const loopback = {
    redirectUri: "http://127.0.0.1:49123/oauth/callback",
    callback,
    cancel: vi.fn(async () => undefined),
  };
  return { loopback, resolveCallback };
}

function encodeBase64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function tokenResponse(accessToken = ACCESS_TOKEN, refreshToken = REFRESH_TOKEN) {
  return new Response(JSON.stringify({
    issued_tokens: [
      {
        scope: "kilo-gateway:inference",
        access_token: accessToken,
        expires_in: 600,
      },
    ],
    refresh_token: refreshToken,
    refresh_token_expires_in: 60 * 60 * 24 * 30,
  }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function storedCredentials(overrides: Partial<KiloOAuthCredentials> = {}) {
  return JSON.stringify({
    clientId: CLIENT_ID,
    accessToken: "expired-access-token-for-tests-123456",
    refreshToken: REFRESH_TOKEN,
    accessTokenExpiresAt: 0,
    ...overrides,
  } satisfies KiloOAuthCredentials);
}

describe("Kilo OAuth 2.1 PKCE", () => {
  it("registers a local public client, requests only inference scope and stores rotating tokens", async () => {
    const { loopback, resolveCallback } = createLoopback();
    const requests: Array<{ url: string; init?: RequestInit }> = [];
    let authorizationUrl = new URL("https://uts.kiloapps.io/authorize");
    let stored = "";
    const fetchImpl: typeof fetch = vi.fn(async (input, init) => {
      const url = String(input);
      requests.push({ url, init });
      if (url.endsWith("/register")) {
        return new Response(JSON.stringify({ client_id: CLIENT_ID }), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/token")) return tokenResponse();
      throw new Error("Unexpected Kilo OAuth endpoint");
    });
    const dependencies: Partial<KiloOAuthDependencies> = {
      isNativeDesktop: () => true,
      startLoopback: vi.fn(async () => loopback),
      openExternalUrl: vi.fn(async (url) => {
        authorizationUrl = new URL(url);
        resolveCallback(new URLSearchParams({
          code: "single-use-auth-code",
          state: authorizationUrl.searchParams.get("state") ?? "",
          iss: "https://uts.kiloapps.io",
        }));
      }),
      fetch: fetchImpl,
      getSecret: async () => null,
      saveSecret: async (value) => { stored = value; },
      deleteSecret: vi.fn(async () => undefined),
      now: () => 1_000_000,
      delay: async () => undefined,
    };

    await connectKiloOAuth(dependencies);

    expect(requests).toHaveLength(2);
    expect(requests[0].url).toBe("https://uts.kiloapps.io/register");
    const registration = JSON.parse(String(requests[0].init?.body));
    expect(registration).toMatchObject({
      client_name: "NOVA",
      redirect_uris: [loopback.redirectUri],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    });
    expect(registration).not.toHaveProperty("client_secret");
    expect(authorizationUrl.origin).toBe("https://uts.kiloapps.io");
    expect(authorizationUrl.pathname).toBe("/authorize");
    expect(authorizationUrl.searchParams.get("response_type")).toBe("code");
    expect(authorizationUrl.searchParams.get("client_id")).toBe(CLIENT_ID);
    expect(authorizationUrl.searchParams.get("redirect_uri")).toBe(loopback.redirectUri);
    expect(authorizationUrl.searchParams.get("scope")).toBe("kilo-gateway:inference");
    expect(authorizationUrl.searchParams.get("resource")).toBe("https://ai-gateway.kilo.ai");
    expect(authorizationUrl.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authorizationUrl.searchParams.get("state")).toBeTruthy();

    const exchangeBody = new URLSearchParams(String(requests[1].init?.body));
    const verifier = exchangeBody.get("code_verifier") ?? "";
    expect(verifier.length).toBeGreaterThanOrEqual(43);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
    expect(authorizationUrl.searchParams.get("code_challenge"))
      .toBe(encodeBase64Url(new Uint8Array(digest)));
    expect(exchangeBody.get("grant_type")).toBe("authorization_code");
    expect(exchangeBody.get("client_id")).toBe(CLIENT_ID);
    expect(exchangeBody.get("code")).toBe("single-use-auth-code");
    expect(exchangeBody.get("redirect_uri")).toBe(loopback.redirectUri);

    const credentials = JSON.parse(stored) as KiloOAuthCredentials;
    expect(credentials).toMatchObject({
      clientId: CLIENT_ID,
      accessToken: ACCESS_TOKEN,
      refreshToken: REFRESH_TOKEN,
      accessTokenExpiresAt: 1_600_000,
      refreshTokenExpiresAt: 1_000_000 + 60 * 60 * 24 * 30 * 1000,
    });
  });

  it("rejects a callback with a wrong state or issuer before exchanging the code", async () => {
    const { loopback, resolveCallback } = createLoopback();
    const fetchImpl: typeof fetch = vi.fn(async () =>
      new Response(JSON.stringify({ client_id: CLIENT_ID }), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      }),
    );
    const dependencies: Partial<KiloOAuthDependencies> = {
      isNativeDesktop: () => true,
      startLoopback: vi.fn(async () => loopback),
      openExternalUrl: vi.fn(async () => {
        resolveCallback(new URLSearchParams({
          code: "should-not-be-exchanged",
          state: "wrong-state",
          iss: "https://uts.kiloapps.io",
        }));
      }),
      fetch: fetchImpl,
      getSecret: async () => null,
      saveSecret: vi.fn(async () => undefined),
      deleteSecret: vi.fn(async () => undefined),
    };

    await expect(connectKiloOAuth(dependencies)).rejects.toThrow(/проверку безопасности/i);
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(loopback.cancel).toHaveBeenCalledOnce();
  });

  it("revokes Kilo access and verifies local Keychain deletion", async () => {
    let stored: string | null = storedCredentials({
      accessToken: ACCESS_TOKEN,
      accessTokenExpiresAt: 60_000,
    });
    const fetchImpl: typeof fetch = vi.fn(async (input, init) => {
      expect(String(input)).toBe("https://uts.kiloapps.io/revoke");
      expect(new URLSearchParams(String(init?.body)).get("client_id")).toBe(CLIENT_ID);
      expect(new URLSearchParams(String(init?.body)).get("token")).toBe(REFRESH_TOKEN);
      return new Response(null, { status: 200 });
    });
    const deleteSecret = vi.fn(async () => { stored = null; });

    const result = await disconnectKiloOAuth({
      isNativeDesktop: () => true,
      fetch: fetchImpl,
      getSecret: async () => stored,
      saveSecret: vi.fn(async (value) => { stored = value; }),
      deleteSecret,
      now: () => 10_000,
      delay: async () => undefined,
    });

    expect(result).toEqual({ revoked: true });
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(deleteSecret).toHaveBeenCalledOnce();
    expect(stored).toBeNull();
  });

  it("removes the local Kilo session even if remote revocation is unavailable", async () => {
    let stored: string | null = storedCredentials();
    const deleteSecret = vi.fn(async () => { stored = null; });

    const result = await disconnectKiloOAuth({
      isNativeDesktop: () => true,
      fetch: vi.fn(async () => { throw new TypeError("network unavailable"); }),
      getSecret: async () => stored,
      saveSecret: vi.fn(async (value) => { stored = value; }),
      deleteSecret,
      now: () => 10_000,
      delay: async () => undefined,
    });

    expect(result).toEqual({ revoked: false });
    expect(deleteSecret).toHaveBeenCalledOnce();
    expect(stored).toBeNull();
  });

  it("does not start an OAuth flow outside the native desktop app", async () => {
    const startLoopback = vi.fn();
    const openExternalUrl = vi.fn();
    await expect(connectKiloOAuth({
      isNativeDesktop: () => false,
      startLoopback: startLoopback as KiloOAuthDependencies["startLoopback"],
      openExternalUrl,
    })).rejects.toThrow(/только в настольной NOVA/i);
    expect(startLoopback).not.toHaveBeenCalled();
    expect(openExternalUrl).not.toHaveBeenCalled();
  });
});

describe("Kilo rotating refresh tokens", () => {
  it("serializes concurrent refreshes and persists the new refresh token once", async () => {
    let stored = storedCredentials();
    const fetchImpl: typeof fetch = vi.fn(async () => tokenResponse(
      "kilo-new-access-token-for-tests-123456",
      "kilo-new-refresh-token-for-tests-123456",
    ));
    const saveSecret = vi.fn(async (value: string) => { stored = value; });
    const deleteSecret = vi.fn(async () => { stored = ""; });
    const manager = createKiloOAuthTokenManager({
      fetch: fetchImpl,
      getSecret: async () => stored,
      saveSecret,
      deleteSecret,
      now: () => 10_000,
      delay: async () => undefined,
    });

    const [first, second] = await Promise.all([
      manager.getAccessToken(),
      manager.getAccessToken(),
    ]);

    expect(first).toBe("kilo-new-access-token-for-tests-123456");
    expect(second).toBe(first);
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(saveSecret).toHaveBeenCalledOnce();
    expect(deleteSecret).not.toHaveBeenCalled();
    expect(JSON.parse(stored)).toMatchObject({
      accessToken: first,
      refreshToken: "kilo-new-refresh-token-for-tests-123456",
    });
    const refreshRequest = new URLSearchParams(
      String(vi.mocked(fetchImpl).mock.calls[0][1]?.body),
    );
    expect(refreshRequest.get("grant_type")).toBe("refresh_token");
    expect(refreshRequest.get("refresh_token")).toBe(REFRESH_TOKEN);
  });

  it("does not replay a refresh token after an uncertain server failure", async () => {
    let stored: string | null = storedCredentials();
    const fetchImpl: typeof fetch = vi.fn(async () => new Response(
      JSON.stringify({ error: "temporarily_unavailable" }),
      { status: 503, headers: { "Content-Type": "application/json" } },
    ));
    const deleteSecret = vi.fn(async () => { stored = null; });
    const manager = createKiloOAuthTokenManager({
      fetch: fetchImpl,
      getSecret: async () => stored,
      saveSecret: vi.fn(async (value) => { stored = value; }),
      deleteSecret,
      now: () => 10_000,
      delay: async () => undefined,
    });

    await expect(manager.getAccessToken()).rejects.toThrow(/подключи Kilo заново/i);
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(deleteSecret).toHaveBeenCalledOnce();
    expect(stored).toBeNull();
  });
});
