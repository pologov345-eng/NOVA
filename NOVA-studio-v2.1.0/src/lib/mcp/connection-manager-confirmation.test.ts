// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMcpServerEntry } from "./validation";
import { useMcpStore } from "../../store/mcp";
import { captureMcpLifecycleEpoch } from "./revocation";

interface CapturedRemoteOptions {
  confirmCrossOriginIssuer?: (
    issuer: URL,
    server: URL,
  ) => boolean | Promise<boolean>;
  redirectToAuthorization?: (url: URL) => void | Promise<void>;
}

const confirmation = vi.hoisted(() => ({ request: vi.fn() }));
const remote = vi.hoisted(() => ({
  options: null as CapturedRemoteOptions | null,
  connect: vi.fn(),
}));

vi.mock("../confirmation", () => ({
  requestConfirmation: confirmation.request,
}));

vi.mock("./remote-client", () => {
  class McpNeedsAuthError extends Error {}
  return {
    McpNeedsAuthError,
    RemoteMcpClient: class RemoteMcpClient {
      constructor(_entry: unknown, options: CapturedRemoteOptions) {
        remote.options = options;
      }
      async connect() {
        remote.connect();
        await remote.options?.redirectToAuthorization?.(
          new URL("https://login.example.net/authorize"),
        );
        throw new McpNeedsAuthError();
      }
      async close() {}
    },
  };
});

vi.mock("./tauri-host", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./tauri-host")>();
  return {
    ...actual,
    getMcpPlatformCapabilities: vi.fn(async () => ({
      remoteStreaming: false,
      stdio: false,
      oauthLoopback: false,
      skillScripts: false,
      localAgents: false,
    })),
    isTauriMcpHost: vi.fn(() => false),
  };
});

import { McpConnectionManager } from "./connection-manager";

describe("MCP cross-origin issuer confirmation", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    useMcpStore.setState({
      globalEnabled: true,
      servers: {},
      runtime: {},
      _hasHydrated: true,
    });
  });

  beforeEach(() => {
    confirmation.request.mockReset();
    remote.options = null;
    remote.connect.mockReset();
  });

  it("coalesces concurrent manager connects for the same server", async () => {
    const entry = createMcpServerEntry(
      {
        name: "Concurrent MCP",
        enabled: true,
        transport: "streamable-http",
        url: "https://mcp.example.com/rpc",
        oauth: {
          type: "authorization-code",
          issuer: "https://login.example.net",
          clientRegistration: "manual",
          clientId: "nova-client",
          scopes: [],
        },
      },
      { id: "mcp-concurrent-manager", now: 1 },
    );
    useMcpStore.setState({
      globalEnabled: true,
      servers: { [entry.id]: entry },
      runtime: {},
      _hasHydrated: true,
    });
    const manager = new McpConnectionManager();

    await Promise.all([
      manager.testServer(entry.id),
      manager.testServer(entry.id),
    ]);

    expect(remote.connect).toHaveBeenCalledOnce();
    await manager.close(entry.id);
  });

  it("does not start a replacement connect until close drains the old attempt", async () => {
    const entry = createMcpServerEntry(
      {
        name: "Closing MCP",
        enabled: true,
        transport: "streamable-http",
        url: "https://mcp.example.com/rpc",
        oauth: {
          type: "authorization-code",
          issuer: "https://login.example.net",
          clientRegistration: "manual",
          clientId: "nova-client",
          scopes: [],
        },
      },
      { id: "mcp-close-barrier", now: 1 },
    );
    useMcpStore.setState({
      globalEnabled: true,
      servers: { [entry.id]: entry },
      runtime: {},
      _hasHydrated: true,
    });
    let notifyStarted!: () => void;
    let releaseConnect!: () => void;
    const started = new Promise<void>((resolve) => {
      notifyStarted = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      releaseConnect = resolve;
    });
    remote.connect.mockImplementationOnce(async () => {
      notifyStarted();
      await gate;
    });
    const manager = new McpConnectionManager();

    const first = manager.testServer(entry.id);
    await started;
    const closing = manager.close(entry.id);
    const replacement = manager.testServer(entry.id);

    expect(remote.connect).toHaveBeenCalledOnce();
    releaseConnect();
    await Promise.all([first, closing, replacement]);
    expect(remote.connect).toHaveBeenCalledTimes(2);
  });

  it("rebuilds a lost web OAuth URL after reconnecting an unauthorized server", async () => {
    const entry = createMcpServerEntry(
      {
        name: "OAuth MCP",
        enabled: true,
        transport: "streamable-http",
        url: "https://mcp.example.com/rpc",
        oauth: {
          type: "authorization-code",
          issuer: "https://login.example.net",
          clientRegistration: "manual",
          clientId: "nova-client",
          scopes: [],
        },
      },
      { id: "oauth-mcp-reconnect", now: 1 },
    );
    useMcpStore.setState({
      globalEnabled: true,
      servers: { [entry.id]: entry },
      runtime: {},
      _hasHydrated: true,
    });
    const popup = vi
      .spyOn(window, "open")
      .mockReturnValue({} as WindowProxy);
    const manager = new McpConnectionManager();

    await manager.authorizeServer(entry.id);

    expect(popup).toHaveBeenCalledWith(
      "https://login.example.net/authorize",
      "nova-mcp-oauth",
      "popup,width=620,height=760",
    );
  });

  it("awaits and honors an asynchronous denial", async () => {
    confirmation.request.mockResolvedValue(false);
    const entry = createMcpServerEntry(
      {
        name: "OAuth MCP",
        enabled: true,
        transport: "streamable-http",
        url: "https://mcp.example.com/rpc",
      },
      { id: "oauth-mcp", now: 1 },
    );
    const manager = new McpConnectionManager();

    await (
      manager as unknown as {
        createRemote: (value: typeof entry, epoch: number) => Promise<unknown>;
      }
    ).createRemote(entry, captureMcpLifecycleEpoch());

    const approve = remote.options?.confirmCrossOriginIssuer;
    expect(approve).toBeTypeOf("function");
    await expect(
      approve!(
        new URL("https://login.example.net"),
        new URL("https://mcp.example.com"),
      ),
    ).resolves.toBe(false);
    expect(confirmation.request).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining("https://login.example.net"),
      }),
    );
  });
});
