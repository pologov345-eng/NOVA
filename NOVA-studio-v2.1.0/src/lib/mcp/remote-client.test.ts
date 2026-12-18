import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMcpServerEntry } from "./validation";

const sdk = vi.hoisted(() => ({
  connect: vi.fn(),
  streamable: vi.fn(),
  sse: vi.fn(),
  finishAuth: vi.fn(),
  closeTransport: vi.fn(),
  unauthorized: undefined as unknown,
}));

vi.mock("@modelcontextprotocol/client", () => {
  class Client {
    private transport?: {
      close: () => Promise<void>;
    };
    connect = async (transport: unknown, ...args: unknown[]) => {
      this.transport = transport as { close: () => Promise<void> };
      return sdk.connect(transport, ...args);
    };
    close = vi.fn(async () => {
      await this.transport?.close();
    });
    listTools = vi.fn().mockResolvedValue({ tools: [] });
    getInstructions = vi.fn();
    callTool = vi.fn();
  }
  class StreamableHTTPClientTransport {
    readonly options: Record<string, any>;
    constructor(...args: unknown[]) {
      this.options = (args[1] ?? {}) as Record<string, any>;
      sdk.streamable(...args);
    }
    finishAuth(params: URLSearchParams) {
      return sdk.finishAuth(this, params);
    }
    close() {
      return sdk.closeTransport(this);
    }
  }
  class SSEClientTransport {
    constructor(...args: unknown[]) {
      sdk.sse(...args);
    }
  }
  class ClientCredentialsProvider {
    clientMetadata = { redirect_uris: [] };
    constructor() {}
    clientInformation() {
      return { client_id: "test" };
    }
    tokens() {
      return undefined;
    }
    saveTokens() {}
    redirectToAuthorization() {}
    saveCodeVerifier() {}
    codeVerifier() {
      return "";
    }
    prepareTokenRequest() {
      return new URLSearchParams({ grant_type: "client_credentials" });
    }
  }
  return {
    Client,
    StreamableHTTPClientTransport,
    SSEClientTransport,
    ClientCredentialsProvider,
    UnauthorizedError: {
      isInstance: (error: unknown) => error === sdk.unauthorized,
    },
  };
});

import { McpNeedsAuthError, RemoteMcpClient } from "./remote-client";

describe("remote MCP transport selection", () => {
  beforeEach(() => {
    sdk.connect.mockReset();
    sdk.streamable.mockClear();
    sdk.sse.mockClear();
    sdk.finishAuth.mockReset();
    sdk.closeTransport.mockReset();
    sdk.unauthorized = undefined;
    sdk.connect.mockRejectedValue(new Error("HTTP 403"));
  });

  it("never falls back from Streamable HTTP to legacy SSE after an auth or connection error", async () => {
    const entry = createMcpServerEntry(
      {
        name: "Remote",
        transport: "streamable-http",
        url: "https://mcp.example.com/rpc",
      },
      { id: "remote" },
    );
    await expect(new RemoteMcpClient(entry).connect()).rejects.toThrow(
      "HTTP 403",
    );
    expect(sdk.streamable).toHaveBeenCalledOnce();
    expect(sdk.sse).not.toHaveBeenCalled();
  });

  it("does not reconnect after close while OAuth token exchange is pending", async () => {
    const state = "oauth-close-state";
    const entry = createMcpServerEntry(
      {
        name: "OAuth close race",
        transport: "streamable-http",
        url: "https://mcp.example.com/rpc",
        oauth: {
          type: "authorization-code",
          issuer: "https://auth.example.com",
          clientRegistration: "manual",
          clientId: "nova-client",
          scopes: [],
          pendingAuthorization: {
            state,
            codeVerifier: "fixture-pkce-verifier",
            createdAt: Date.now(),
          },
        },
      },
      { id: "oauth-close-race" },
    );
    const client = new RemoteMcpClient(entry);
    const unauthorized = new Error("authorization required");
    sdk.unauthorized = unauthorized;
    sdk.connect.mockRejectedValueOnce(unauthorized);
    await expect(client.connect()).rejects.toBeInstanceOf(McpNeedsAuthError);

    let release!: () => void;
    sdk.finishAuth.mockImplementationOnce(
      () => new Promise<void>((resolve) => { release = resolve; }),
    );
    const pending = client.finishAuthorization(
      new URLSearchParams({ state, code: "fixture-code" }),
    );
    await client.close();
    release();
    await expect(pending).rejects.toThrow("closed during OAuth authorization");
    expect(sdk.streamable).toHaveBeenCalledOnce();
    expect(sdk.connect).toHaveBeenCalledOnce();
  });

  it("does not resurrect a connection closed while its handshake is pending", async () => {
    const entry = createMcpServerEntry(
      {
        name: "Closing remote",
        transport: "streamable-http",
        url: "https://mcp.example.com/rpc",
      },
      { id: "closing" },
    );
    const client = new RemoteMcpClient(entry);
    let release!: () => void;
    sdk.connect.mockImplementationOnce(
      () => new Promise<void>((resolve) => { release = resolve; }),
    );

    const pending = client.connect();
    await client.close();
    release();
    await expect(pending).rejects.toThrow("MCP connection was closed");
    await expect(client.discovery()).rejects.toThrow("not connected");
    expect(sdk.streamable).toHaveBeenCalledOnce();
    expect(sdk.closeTransport).toHaveBeenCalledOnce();
  });

  it("coalesces concurrent connection attempts into one handshake", async () => {
    const entry = createMcpServerEntry(
      {
        name: "Concurrent remote",
        transport: "streamable-http",
        url: "https://mcp.example.com/rpc",
      },
      { id: "concurrent" },
    );
    const client = new RemoteMcpClient(entry);
    let release!: () => void;
    sdk.connect.mockImplementationOnce(
      () => new Promise<void>((resolve) => { release = resolve; }),
    );

    const first = client.connect();
    const second = client.connect();
    expect(sdk.streamable).toHaveBeenCalledOnce();
    expect(sdk.connect).toHaveBeenCalledOnce();

    release();
    const [left, right] = await Promise.all([first, second]);
    expect(left).toEqual(right);
    expect(left.tools).toEqual([]);
    await client.close();
  });

  it("closes a failed transport before allowing a clean retry", async () => {
    const entry = createMcpServerEntry(
      {
        name: "Retryable remote",
        transport: "streamable-http",
        url: "https://mcp.example.com/rpc",
      },
      { id: "retryable" },
    );
    const client = new RemoteMcpClient(entry);
    const firstError = new Error("temporary discovery failure");
    sdk.connect
      .mockRejectedValueOnce(firstError)
      .mockResolvedValueOnce(undefined);
    // Cleanup failures must not hide the original connection error.
    sdk.closeTransport.mockRejectedValueOnce(new Error("cleanup failed"));

    await expect(client.connect()).rejects.toBe(firstError);
    expect(sdk.closeTransport).toHaveBeenCalledOnce();

    const discovery = await client.connect();
    expect(discovery.tools).toEqual([]);
    expect(sdk.streamable).toHaveBeenCalledTimes(2);
    expect(sdk.connect).toHaveBeenCalledTimes(2);
    await client.close();
  });

  it("cleans up a failed post-OAuth reconnect so a later connect can retry", async () => {
    const state = "oauth-reconnect-retry-state";
    const entry = createMcpServerEntry(
      {
        name: "OAuth reconnect retry",
        transport: "streamable-http",
        url: "https://mcp.example.com/rpc",
        oauth: {
          type: "authorization-code",
          issuer: "https://auth.example.com",
          clientRegistration: "manual",
          clientId: "nova-client",
          scopes: [],
          pendingAuthorization: {
            state,
            codeVerifier: "fixture-pkce-verifier",
            createdAt: Date.now(),
          },
        },
      },
      { id: "oauth-reconnect-retry" },
    );
    const client = new RemoteMcpClient(entry);
    const unauthorized = new Error("authorization required");
    sdk.unauthorized = unauthorized;
    const reconnectError = new Error("temporary OAuth reconnect failure");
    sdk.connect
      .mockRejectedValueOnce(unauthorized)
      .mockRejectedValueOnce(reconnectError)
      .mockResolvedValueOnce(undefined);

    await expect(client.connect()).rejects.toBeInstanceOf(McpNeedsAuthError);
    await expect(
      client.finishAuthorization(
        new URLSearchParams({ state, code: "fixture-code" }),
      ),
    ).rejects.toBe(reconnectError);

    expect(sdk.closeTransport).toHaveBeenCalledTimes(2);
    const discovery = await client.connect();
    expect(discovery.tools).toEqual([]);
    expect(sdk.connect).toHaveBeenCalledTimes(3);
    await client.close();
  });

  it("constructs legacy SSE only when the configuration explicitly selects it", async () => {
    const entry = createMcpServerEntry(
      {
        name: "Legacy",
        transport: "sse",
        url: "https://mcp.example.com/sse",
      },
      { id: "legacy" },
    );
    await expect(new RemoteMcpClient(entry).connect()).rejects.toThrow(
      "HTTP 403",
    );
    expect(sdk.sse).toHaveBeenCalledOnce();
    expect(sdk.streamable).not.toHaveBeenCalled();
  });

  it("finishes OAuth on the started transport and reconnects with a fresh transport", async () => {
    const state = "oauth-state-fixture";
    const entry = createMcpServerEntry(
      {
        name: "OAuth remote",
        transport: "streamable-http",
        url: "https://mcp.example.com/rpc",
        oauth: {
          type: "authorization-code",
          issuer: "https://auth.example.com",
          clientRegistration: "manual",
          clientId: "nova-client",
          scopes: [],
          pendingAuthorization: {
            state,
            codeVerifier: "fixture-pkce-verifier",
            createdAt: Date.now(),
          },
        },
      },
      { id: "oauth-remote" },
    );
    const client = new RemoteMcpClient(entry);
    const unauthorized = new Error("authorization required");
    sdk.unauthorized = unauthorized;
    sdk.connect
      .mockRejectedValueOnce(unauthorized)
      .mockResolvedValueOnce(undefined);
    sdk.finishAuth.mockImplementation(async (transport, params) => {
      expect(params.get("code")).toBe("fixture-authorization-code");
      await transport.options.authProvider.saveTokens({
        access_token: "fixture-access-token",
        token_type: "Bearer",
        issuer: "https://auth.example.com",
      });
    });

    await expect(client.connect()).rejects.toBeInstanceOf(McpNeedsAuthError);
    const authorizationTransport = sdk.connect.mock.calls[0][0];
    const discovery = await client.finishAuthorization(
      new URLSearchParams({
        state,
        code: "fixture-authorization-code",
      }),
    );
    const connectedTransport = sdk.connect.mock.calls[1][0];

    expect(sdk.finishAuth).toHaveBeenCalledOnce();
    expect(sdk.finishAuth).toHaveBeenCalledWith(
      authorizationTransport,
      expect.any(URLSearchParams),
    );
    expect(sdk.closeTransport).toHaveBeenCalledOnce();
    expect(sdk.streamable).toHaveBeenCalledTimes(2);
    expect(connectedTransport).not.toBe(authorizationTransport);
    expect(discovery.tools).toEqual([]);
    await client.close();
  });
});
