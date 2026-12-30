import { describe, expect, it } from "vitest";

import { buildRunSystemPromptSuffix } from "./run-system-prompt";

describe("run system prompt task intent policy", () => {
  it("includes user-intent guidance in normal chat runs", () => {
    const suffix = buildRunSystemPromptSuffix({
      mode: "chat",
      memory: "",
      autoSkills: "",
      mandatorySkills: "",
      customSystemPrompt: "",
      planMode: "",
    });
    expect(suffix).toContain("<task_intent_policy>");
    expect(suffix).toContain("do not edit project files");
    expect(suffix).toContain("perform the requested work");
  });

  it("keeps isolated utility and subagent prompts unchanged", () => {
    for (const mode of ["auto_qa", "subagent"] as const) {
      expect(
        buildRunSystemPromptSuffix({
          mode,
          memory: "",
          autoSkills: "",
          mandatorySkills: "",
          customSystemPrompt: "",
          planMode: "",
        }),
      ).toBe("");
    }
  });
});
