// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { useSettingsStore } from "../../store/settings";
import type { MergedMessage } from "../../types";
import { MessageBubble } from "./MessageBubble";

const message: MergedMessage = {
  id: "user-provider-route",
  role: "user",
  blocks: [{ type: "text", id: "request", content: "Build the app" }],
  providerRouteHistory: [
    {
      operation: "generate",
      providerName: "OpenAI",
      model: "gpt-4.1",
      method: "automatic",
      selectionReason: "best_match",
      excludedProviders: [],
      recordedAt: 1_000,
    },
    {
      operation: "retry",
      providerName: "Qwen",
      model: "qwen3-coder-480b",
      method: "automatic",
      selectionReason: "failover",
      excludedProviders: [
        {
          providerName: "OpenAI",
          reason: "cooldown",
          failureKind: "server",
        },
      ],
      recordedAt: 2_000,
    },
  ],
};

describe("MessageBubble provider route history", () => {
  beforeEach(() => {
    useSettingsStore.setState((state) => ({
      system: { ...state.system, language: "en" },
    }));
  });

  it("shows the latest model and keeps previous selections available", async () => {
    const user = userEvent.setup();
    render(<MessageBubble message={message} />);

    expect(
      screen.getByText(/Selected model: Retry: Qwen · qwen3-coder-480b/),
    ).toBeInTheDocument();
    expect(screen.getByText(/switched after: OpenAI: server failure/))
      .toBeInTheDocument();

    await user.click(screen.getByText("Earlier model selections (1)"));
    expect(screen.getByText(/Request: OpenAI · gpt-4.1/)).toBeInTheDocument();
  });
});
