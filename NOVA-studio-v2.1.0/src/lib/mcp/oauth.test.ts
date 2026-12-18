import { describe, expect, it, vi } from "vitest";
import type { OAuthDiscoveryState } from "@modelcontextprotocol/client";
import {
  createMcpOAuthProvider,
  MCP_OAUTH_PENDING_TTL_MS,
  validateOAuthCallbackState,
} from "./oauth";
import type { McpAuthorizationCodeOAuthConfig, McpOAuthConfig } from "./types";

describe("MCP OAuth provider", () => {
  it("persists PKCE state/verifier, validates callback state, and clears pending data after tokens", async () => {
    let persisted: McpOAuthConfig | undefined;
    const config: McpAuthorizationCodeOAuthConfig = {
      type: "authorization-code",
      clientRegistration: "manual",
      clientId: "open-builder",
      scopes: ["tools.read"],
      redirectUri: "https://builder.example.com/mcp/oauth/callback",
    };
    const provider = createMcpOAuthProvider({
      serverUrl: "https://mcp.example.com/rpc",
      config,
      persist: (next) => {
        persisted = next;
      },
    });

    const state = await provider.state!();
    await provider.saveCodeVerifier("pkce-verifier");
    expect(persisted).toMatchObject({
      pendingAuthorization: {
        state,
        codeVerifier: "pkce-verifier",
      },
    });
    validateOAuthCallbackState(
      persisted as McpAuthorizationCodeOAuthConfig,
      new URLSearchParams({ state, code: "authorization-code" }),
    );
    expect(() =>
      validateOAuthCallbackState(
        persisted as McpAuthorizationCodeOAuthConfig,
        new URLSearchParams({ state: "wrong", code: "authorization-code" }),
      ),
    ).toThrow(/state validation failed/i);
    const duplicateState = new URLSearchParams({
      state,
      code: "authorization-code",
    });
    duplicateState.append("state", state);
    expect(() =>
      validateOAuthCallbackState(
        persisted as McpAuthorizationCodeOAuthConfig,
        duplicateState,
      ),
    ).toThrow(/duplicate state/i);

    const ambiguousResponse = new URLSearchParams({
      state,
      code: "authorization-code",
      error: "access_denied",
    });
    expect(() =>
      validateOAuthCallbackState(
        persisted as McpAuthorizationCodeOAuthConfig,
        ambiguousResponse,
      ),
    ).toThrow(/both code and error/i);
    expect(() =>
      validateOAuthCallbackState(
        persisted as McpAuthorizationCodeOAuthConfig,
        new URLSearchParams({ state, code: "authorization-code" }),
        (persisted as McpAuthorizationCodeOAuthConfig).pendingAuthorization!
          .createdAt +
          MCP_OAUTH_PENDING_TTL_MS +
          1,
      ),
    ).toThrow(/expired/i);

    await provider.saveTokens({
      access_token: "access",
      token_type: "Bearer",
      refresh_token: "refresh",
      expires_in: 60,
      issuer: "https://auth.example.com",
    });
    expect(persisted).toMatchObject({
      issuer: "https://auth.example.com",
      tokens: {
        accessToken: "access",
        refreshToken: "refresh",
      },
      pendingAuthorization: undefined,
    });
    expect(() => provider.codeVerifier!()).toThrow(/missing or expired/i);

    await provider.saveCodeVerifier("another-verifier");
    await provider.invalidateCredentials!("verifier");
    expect(() => provider.codeVerifier!()).toThrow(/missing or expired/i);
  });

  it("pins the MCP resource and accepts only a valid parent resource path", async () => {
    const redirect = vi.fn();
    const provider = createMcpOAuthProvider({
      serverUrl: "https://mcp.example.com/rpc",
      config: {
        type: "authorization-code",
        issuer: "https://login.example.net",
        clientRegistration: "manual",
        clientId: "open-builder",
        scopes: [],
        redirectUri: "https://builder.example.com/mcp/oauth/callback",
      },
      persist: () => {},
      redirectToAuthorization: redirect,
      confirmCrossOriginIssuer: () => false,
    });

    await expect(
      provider.validateResourceURL!(
        "https://mcp.example.com/rpc",
        "https://evil.example.net/resource",
      ),
    ).rejects.toThrow(/parent resource paths/i);
    await expect(
      provider.validateResourceURL!(
        "https://mcp.example.com/rpc",
        "https://mcp.example.com/admin",
      ),
    ).rejects.toThrow(/parent resource paths/i);
    await expect(
      provider.validateResourceURL!("https://mcp.example.com/rpc"),
    ).resolves.toEqual(new URL("https://mcp.example.com/rpc"));
    await expect(
      provider.validateResourceURL!(
        "https://mcp.example.com/rpc",
        "https://mcp.example.com/",
      ),
    ).resolves.toEqual(new URL("https://mcp.example.com/rpc"));
    await expect(
      provider.redirectToAuthorization!(
        new URL("https://login.example.net/authorize"),
      ),
    ).rejects.toThrow(/not approved/i);
    expect(redirect).not.toHaveBeenCalled();
  });

  it("rejects HTTP authorization-server issuers and endpoints, including loopback", async () => {
    expect(() =>
      createMcpOAuthProvider({
        serverUrl: "https://mcp.example.com/rpc",
        config: {
          type: "authorization-code",
          issuer: "http://127.0.0.2:9000",
          clientRegistration: "manual",
          clientId: "nova-client",
          scopes: [],
        },
        persist: () => {},
      }),
    ).toThrow(/must use HTTPS/i);

    expect(() =>
      createMcpOAuthProvider({
        serverUrl: "https://mcp.example.com/rpc",
        config: {
          type: "authorization-code",
          issuer: "https://login.example.net?client_secret=fixture-value", // betterleaks:allow -- synthetic invalid-issuer fixture
          clientRegistration: "manual",
          clientId: "nova-client",
          scopes: [],
        },
        persist: () => {},
      }),
    ).toThrow(/secret query parameters/i);

    const loopbackEndpointProvider = createMcpOAuthProvider({
      serverUrl: "https://mcp.example.com/rpc",
      config: {
        type: "authorization-code",
        clientRegistration: "manual",
        clientId: "nova-client",
        scopes: [],
      },
      persist: () => {},
    });
    await expect(
      loopbackEndpointProvider.redirectToAuthorization!(
        new URL("http://127.0.0.2:9000/authorize"),
      ),
    ).rejects.toThrow(/must use HTTPS/i);

    const secureIssuerProvider = createMcpOAuthProvider({
      serverUrl: "https://mcp.example.com/rpc",
      config: {
        type: "authorization-code",
        issuer: "https://login.example.net",
        clientRegistration: "manual",
        clientId: "nova-client",
        scopes: [],
      },
      persist: () => {},
      confirmCrossOriginIssuer: () => true,
    });
    await expect(
      secureIssuerProvider.redirectToAuthorization!(
        new URL("http://login.example.net/authorize"),
      ),
    ).rejects.toThrow(/must use HTTPS/i);
  });

  it("requires the authorization server to advertise S256 PKCE support", async () => {
    const config: McpAuthorizationCodeOAuthConfig = {
      type: "authorization-code",
      clientRegistration: "manual",
      clientId: "nova-client",
      scopes: [],
    };
    const provider = createMcpOAuthProvider({
      serverUrl: "https://mcp.example.com/rpc",
      config,
      persist: () => {},
    });
    const discovery = {
      authorizationServerUrl: "https://auth.example.com",
      authorizationServerMetadata: {
        issuer: "https://auth.example.com",
        code_challenge_methods_supported: ["S256"],
      },
    } as unknown as OAuthDiscoveryState;

    const metadata = discovery.authorizationServerMetadata!;
    await expect(
      provider.saveDiscoveryState!({
        ...discovery,
        authorizationServerMetadata: {
          ...metadata,
          code_challenge_methods_supported: undefined,
        },
      } as OAuthDiscoveryState),
    ).rejects.toThrow(/explicitly advertise S256/i);
    await expect(
      provider.saveDiscoveryState!({
        ...discovery,
        authorizationServerMetadata: {
          ...metadata,
          code_challenge_methods_supported: ["plain"],
        },
      } as OAuthDiscoveryState),
    ).rejects.toThrow(/explicitly advertise S256/i);

    await expect(
      provider.saveDiscoveryState!(discovery),
    ).resolves.toBeUndefined();
    expect(provider.discoveryState!()).toMatchObject({
      authorizationServerMetadata: {
        code_challenge_methods_supported: ["S256"],
      },
    });
  });

  it("rejects cached authorization-server discovery without S256 support", () => {
    const provider = createMcpOAuthProvider({
      serverUrl: "https://mcp.example.com/rpc",
      config: {
        type: "authorization-code",
        clientRegistration: "manual",
        clientId: "nova-client",
        scopes: [],
        discoveryState: {
          authorizationServerUrl: "https://auth.example.com",
          authorizationServerMetadata: {
            issuer: "https://auth.example.com",
          },
        },
      },
      persist: () => {},
    });
    expect(() => provider.discoveryState!()).toThrow(
      /explicitly advertise S256/i,
    );
  });

  it("rejects insecure or credential-bearing OAuth token endpoints", () => {
    const base = {
      type: "client-credentials" as const,
      clientId: "service",
      clientSecret: "fixture-client-value",
      scopes: [],
    };
    const create = (tokenEndpoint: string) =>
      createMcpOAuthProvider({
        serverUrl: "https://mcp.example.com/rpc",
        config: { ...base, tokenEndpoint },
        persist: () => {},
      });

    expect(() => create("http://auth.example.com/token")).toThrow(
      /must use HTTPS/i,
    );
    const credentialEndpoint = new URL("https://auth.example.com/token");
    credentialEndpoint.username = "fixture-user";
    credentialEndpoint.password = "fixture-value"; // betterleaks:allow -- synthetic invalid-endpoint fixture
    expect(() => create(credentialEndpoint.toString())).toThrow(
      /URL credentials/i,
    );
    expect(() => create("http://localhost:9000/token")).toThrow(/must use HTTPS/i);
    expect(() =>
      create("https://auth.example.com/token?client_secret=fixture-value"), // betterleaks:allow -- synthetic invalid-endpoint fixture
    ).toThrow(/secret query parameters/i);
  });

  it("defaults client-credentials resource to the exact MCP endpoint", async () => {
    const provider = createMcpOAuthProvider({
      serverUrl: "https://mcp.example.com/rpc",
      config: {
        type: "client-credentials",
        issuer: "https://auth.example.com",
        tokenEndpoint: "https://auth.example.com/oauth/token",
        clientId: "service",
        clientSecret: "fixture-client-value",
        scopes: [],
      },
      persist: () => {},
    });

    const params = await provider.prepareTokenRequest!("tools.read");
    expect(params?.get("resource")).toBe("https://mcp.example.com/rpc");
  });

  it("uses the SDK client-credentials grant and persists refreshed tokens", async () => {
    let persisted: McpOAuthConfig | undefined;
    const provider = createMcpOAuthProvider({
      serverUrl: "https://mcp.example.com/rpc",
      config: {
        type: "client-credentials",
        issuer: "https://auth.example.com",
        tokenEndpoint: "https://auth.example.com/oauth/token",
        clientId: "service",
        clientSecret: "fixture-client-value",
        scopes: ["tools.read"],
        resource: "https://mcp.example.com/rpc",
      },
      persist: (next) => {
        persisted = next;
      },
    });

    const params = await provider.prepareTokenRequest!("tools.read");
    expect(params?.get("grant_type")).toBe("client_credentials");
    expect(params?.get("resource")).toBe("https://mcp.example.com/rpc");
    expect(await provider.discoveryState!()).toMatchObject({
      authorizationServerUrl: "https://auth.example.com",
      authorizationServerMetadata: {
        token_endpoint: "https://auth.example.com/oauth/token",
      },
    });
    await provider.saveTokens({
      access_token: "rotated",
      token_type: "Bearer",
      expires_in: 120,
      issuer: "https://auth.example.com",
    });
    expect(persisted).toMatchObject({
      tokens: { accessToken: "rotated" },
    });
  });
});
