// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useSettingsStore } from "../../store/settings";
import { McpServerEditor } from "./McpServerEditor";

vi.mock("localforage", () => ({
  default: {
    getItem: async () => null,
    setItem: async () => undefined,
    removeItem: async () => undefined,
    createInstance: () => ({
      getItem: async () => null,
      setItem: async () => undefined,
      removeItem: async () => undefined,
    }),
  },
}));

describe("MCP server editor GitHub preset", () => {
  beforeEach(() => {
    useSettingsStore.setState((state) => ({
      system: { ...state.system, language: "en" },
    }));
  });

  it("warns that local MCP stdio servers are not sandboxed", async () => {
    const user = userEvent.setup();
    render(
      <McpServerEditor
        desktop
        onCancel={vi.fn()}
        onSave={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("tab", { name: "Local" }));
    expect(
      screen.getByText(
        "NOVA does not sandbox local MCP server processes. They run under your OS account and may access its files and network resources. Only launch servers you trust.",
      ),
    ).toBeInTheDocument();
  });

  it("creates the official GitHub remote connection from a token field", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(
      <McpServerEditor
        desktop
        onCancel={vi.fn()}
        onSave={onSave}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Connect GitHub" }));
    const token = screen.getByLabelText("GitHub personal access token");
    await user.type(token, "github_pat_example");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "GitHub",
        transport: "streamable-http",
        url: "https://api.githubcopilot.com/mcp/",
        headers: { Authorization: "Bearer github_pat_example" },
      }),
    );
  });

  it("does not allow saving the GitHub preset without a token", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(
      <McpServerEditor
        desktop
        onCancel={vi.fn()}
        onSave={onSave}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Connect GitHub" }));
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(onSave).not.toHaveBeenCalled();
  });
});
