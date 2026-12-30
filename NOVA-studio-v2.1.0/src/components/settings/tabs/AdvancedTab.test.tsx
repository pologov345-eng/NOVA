// @vitest-environment jsdom

import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useSettingsStore } from "../../../store/settings";
import { systemDefaults } from "../../../store/settings/system";
import {
  AdvancedTab,
  validateImageCompressionQualityDraft,
} from "./AdvancedTab";

const infraMocks = vi.hoisted(() => ({
  isTauri: vi.fn(() => true),
  getProxyLog: vi.fn(() => []),
  clearProxyLog: vi.fn(),
}));
const mcpMocks = vi.hoisted(() => ({
  getMcpPlatformCapabilities: vi.fn(async () => ({ skillScripts: true })),
}));

vi.mock("../../../lib/infra/proxy", () => infraMocks);
vi.mock("../../../lib/mcp/tauri-host", () => mcpMocks);

describe("AdvancedTab", () => {
  beforeEach(() => {
    useSettingsStore.setState({
      system: { ...systemDefaults, language: "en" },
    });
    vi.clearAllMocks();
    infraMocks.isTauri.mockReturnValue(true);
    mcpMocks.getMcpPlatformCapabilities.mockResolvedValue({
      skillScripts: true,
    });
  });

  it("keeps advanced controls in the documented order", async () => {
    const { container } = render(
      <AdvancedTab form={systemDefaults} setForm={vi.fn()} />,
    );

    await waitFor(() =>
      expect(screen.getByText("Developer Skill scripts")).toBeInTheDocument(),
    );
    expect(screen.getByText("Reverse Proxy")).toBeInTheDocument();

    const content = container.textContent ?? "";
    expect(content.indexOf("Custom instructions")).toBeLessThan(
      content.indexOf("Auto QA"),
    );
    expect(content.indexOf("Auto QA")).toBeLessThan(
      content.indexOf("Developer Skill scripts"),
    );
    expect(content.indexOf("Developer Skill scripts")).toBeLessThan(
      content.indexOf("Reverse Proxy"),
    );
  });

  it("selects task-based, read-only and trusted work permission profiles", async () => {
    const user = userEvent.setup();
    const setForm = vi.fn();
    render(
      <AdvancedTab
        form={systemDefaults}
        setForm={setForm}
        permissionProfileLabels={{
          label: "Permission profile",
          task: "By task",
          readOnly: "Read only",
          trustedWork: "Work mode",
          taskHint: "Task-based permissions.",
          readOnlyHint: "No file edits, commands or package installs.",
          trustedWorkHint: "Work mode.",
          stopFirst: "Stop the current task before changing the permission profile.",
        }}
      />,
    );

    const group = screen.getByRole("group", { name: "Permission profile" });
    expect(within(group).getAllByRole("button")).toHaveLength(3);
    expect(
      within(group).getByRole("button", { name: "By task" }),
    ).toHaveAttribute("aria-pressed", "true");

    await user.click(within(group).getByRole("button", { name: "Read only" }));
    expect(setForm).toHaveBeenLastCalledWith({
      ...systemDefaults,
      permissionProfile: "read_only",
      permissionBrokerBypassEnabled: false,
    });

    await user.click(within(group).getByRole("button", { name: "Work mode" }));
    expect(setForm).toHaveBeenLastCalledWith({
      ...systemDefaults,
      permissionProfile: "trusted_work",
      permissionBrokerBypassEnabled: true,
    });
  });

  it("validates image compression quality drafts without writing invalid numbers", async () => {
    const messages = {
      required: "quality required",
      invalid: "quality invalid",
      outOfRange: "quality out of range",
    };
    expect(validateImageCompressionQualityDraft("", messages)).toBe(
      "quality required",
    );
    expect(validateImageCompressionQualityDraft("Infinity", messages)).toBe(
      "quality invalid",
    );
    expect(validateImageCompressionQualityDraft("0", messages)).toBe(
      "quality out of range",
    );
    expect(validateImageCompressionQualityDraft("1.01", messages)).toBe(
      "quality out of range",
    );
    expect(validateImageCompressionQualityDraft("0.85", messages)).toBe(
      undefined,
    );

    const user = userEvent.setup();
    const setForm = vi.fn();
    render(<AdvancedTab form={systemDefaults} setForm={setForm} />);

    const quality = screen.getByLabelText("Compression quality");
    expect(quality).toHaveAttribute("min", "0.01");
    expect(quality).toHaveAttribute("max", "1");
    expect(quality).toHaveAttribute("step", "0.01");

    await user.clear(quality);
    expect(quality).toHaveAttribute("aria-invalid", "true");
    expect(
      screen.getByText("Enter a compression quality."),
    ).toBeInTheDocument();
    expect(setForm).not.toHaveBeenCalled();

    await user.type(quality, "0.72");
    expect(setForm).toHaveBeenLastCalledWith({
      ...systemDefaults,
      imageCompressionQuality: 0.72,
    });
  });

  it("disables quality editing while preserving the configured value", () => {
    render(
      <AdvancedTab
        form={{
          ...systemDefaults,
          imageCompressionEnabled: false,
          imageCompressionQuality: 0.42,
        }}
        setForm={vi.fn()}
      />,
    );

    const quality = screen.getByLabelText("Compression quality");
    expect(quality).toBeDisabled();
    expect(quality).toHaveValue(0.42);
  });

  it("locks permission profile changes while a task is running", () => {
    render(
      <AdvancedTab
        form={systemDefaults}
        setForm={vi.fn()}
        runtimeChangeLocked
        permissionProfileLabels={{
          label: "Permission profile",
          task: "By task",
          readOnly: "Read only",
          trustedWork: "Work mode",
          taskHint: "Task-based permissions.",
          readOnlyHint: "No file edits, commands or package installs.",
          trustedWorkHint: "Work mode.",
          stopFirst: "Stop the current task before changing the permission profile.",
        }}
      />,
    );

    const group = screen.getByRole("group", {
      name: "Permission profile. Stop the current task before changing the permission profile.",
    });
    expect(group.querySelectorAll("button")).toHaveLength(3);
    for (const button of group.querySelectorAll("button")) {
      expect(button).toBeDisabled();
    }
    expect(
      screen.getByText(
        "Stop the current task before changing the permission profile.",
      ),
    ).toHaveAttribute("id", "permission-profile-hint");
  });
});
