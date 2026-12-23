// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  connectOpenRouterOAuth,
  type OpenRouterOAuthDependencies,
} from "./openrouter-oauth";

function createLoopback() {
  let resolveCallback!: (params: URLSearchParams) => void;
  const callback = new Promise<URLSearchParams>((resolve) => {
    resolveCallback = resolve;
  });
  const loopback = {
    redirectUri: "http://127.0.0.1:49123/callback",
    callback,
    cancel: vi.fn(async () => undefined),
  };
  return { loopback, resolveCallback };
}

function encodeBase64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\\+/g, "-")
    .replace(/\\//g, "_")
    .replace(/=+$/g, "");
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("OpenRouter OAuth PKCE", () => {
  it("uses state + S256 PKCE, exchanges the code, and validates the model catalogue", async () => {
    const { loopback, resolveCallback } = createLoopback();
    let authorizationUrl: URL | null = null;
    let exchangeBody: Record<string, unknown> | null = null;
    const fetchImpl: typeof fetch = vi.fn(async (_input, init) => {
      exchangeBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(JSON.stringify({ key: "sk-or-v1-test-key-created-for-unit-tests" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    const dependencies: Partial<OpenRouterOAuthDependencies> = {
      isNativeDesktop: () => true,
      startLoopback: vi.fn(async (_requestId, _timeoutMs) => loopback),
      openExternalUrl: vi.fn(async (url) => {
        authorizationUrl = new URL(url);
        resolveCallback(new URLSearchParams({
          code: "one-time-auth-code",
          state: authorizationUrl.searchParams.get("state") ?? "",
        }));
      }),
      fetch: fetchImpl,
      fetchModels: vi.fn(async (key) => {
        expect(key).toBe("sk-or-v1-test-key-created-for-unit-tests");
        return ["anthropic/claude-sonnet-4", "openai/gpt-4.1"];
      }),
    };

    const result = await connectOpenRouterOAuth(dependencies);

    expect(result.models).toEqual(["anthropic/claude-sonnet-4", "openai/gpt-4.1"]);
    expect(result.apiKey).toBe("sk-or-v1-test-key-created-for-unit-tests");
    expect(authorizationUrl?.origin).toBe("https://openrouter.ai");
    expect(authorizationUrl?.pathname).toBe("/auth");
    expect(authorizationUrl?.searchParams.get("callback_url")).toBe(loopback.redirectUri);
    expect(authorizationUrl?.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authorizationUrl?.searchParams.get("key_label")).toBe("NOVA");
    expect(authorizationUrl?.searchParams.get("expiration")).toBe("90-days");
    expect(authorizationUrl?.searchParams.get("state")).toBeTruthy();

    const verifier = String(exchangeBody?.code_verifier);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
    expect(authorizationUrl?.searchParams.get("code_challenge"))
      .toBe(encodeBase64Url(new Uint8Array(digest)));
    expect(exchangeBody).toMatchObject({
      code: "one-time-auth-code",
      code_challenge_method: "S256",
    });
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://openrouter.ai/api/v1/auth/keys",
      expect.objectContaining({ method: "POST", cache: "no-store" }),
    );
  });

  it("rejects a callback with the wrong state before exchanging any code", async () => {
    const { loopback, resolveCallback } = createLoopback();
    const fetchImpl: typeof fetch = vi.fn();
    const dependencies: Partial<OpenRouterOAuthDependencies> = {
      isNativeDesktop: () => true,
      startLoopback: vi.fn(async () => loopback),
      openExternalUrl: vi.fn(async () => {
        resolveCallback(new URLSearchParams({ code: "stolen-code", state: "wrong-state" }));
      }),
      fetch: fetchImpl,
      fetchModels: vi.fn(async () => ["openai/gpt-4.1"]),
    };

    await expect(connectOpenRouterOAuth(dependencies)).rejects.toThrow(/проверку безопасности/i);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(loopback.cancel).toHaveBeenCalledOnce();
  });

  it("does not start a browser OAuth flow outside the native desktop app", async () => {
    const startLoopback = vi.fn();
    const openExternalUrl = vi.fn();
    await expect(connectOpenRouterOAuth({
      isNativeDesktop: () => false,
      startLoopback: startLoopback as OpenRouterOAuthDependencies["startLoopback"],
      openExternalUrl,
    })).rejects.toThrow(/только в настольной NOVA/i);
    expect(startLoopback).not.toHaveBeenCalled();
    expect(openExternalUrl).not.toHaveBeenCalled();
  });

  it("does not accept an empty or malformed key exchange response", async () => {
    const { loopback, resolveCallback } = createLoopback();
    const dependencies: Partial<OpenRouterOAuthDependencies> = {
      isNativeDesktop: () => true,
      startLoopback: vi.fn(async () => loopback),
      openExternalUrl: vi.fn(async (url) => {
        resolveCallback(new URLSearchParams({
          code: "one-time-auth-code",
          state: new URL(url).searchParams.get("state") ?? "",
        }));
      }),
      fetch: vi.fn(async () => new Response(JSON.stringify({ key: "" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })),
      fetchModels: vi.fn(async () => ["openai/gpt-4.1"]),
    };

    await expect(connectOpenRouterOAuth(dependencies)).rejects.toThrow(/некорректный ключ/i);
  });
});
