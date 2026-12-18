import { describe, expect, it } from "vitest";

import { parseSkillMd } from "./parser";

describe("parseSkillMd Agent Skills compatibility", () => {
  it("parses standard space-separated allowed-tools and preserves standard metadata", () => {
    const parsed = parseSkillMd(
      [
        "---",
        "name: review-project",
        "description: Review a project without changing files.",
        "allowed-tools: read_file search_files list_directory",
        "license: Apache-2.0",
        "compatibility: NOVA 2.x and local workspace access",
        "metadata:",
        "  author: community",
        "  source: agent-skills",
        "---",
        "Inspect the requested project and report findings.",
      ].join("\n"),
    );

    expect(parsed.frontmatter["allowed-tools"]).toEqual([
      "read_file",
      "search_files",
      "list_directory",
    ]);
    expect(parsed.frontmatter.license).toBe("Apache-2.0");
    expect(parsed.frontmatter.compatibility).toBe(
      "NOVA 2.x and local workspace access",
    );
    expect(parsed.frontmatter.metadata).toEqual({
      author: "community",
      source: "agent-skills",
    });
    expect(parsed.body).toContain("report findings");
  });

  it("continues to accept NOVA's legacy array form and deduplicates tool names", () => {
    const parsed = parseSkillMd(
      [
        "---",
        "name: legacy-skill",
        "description: A legacy NOVA skill.",
        "allowed-tools:",
        "  - read_file",
        "  - write_file",
        "  - read_file",
        "---",
        "Body.",
      ].join("\n"),
    );

    expect(parsed.frontmatter["allowed-tools"]).toEqual([
      "read_file",
      "write_file",
    ]);
  });

  it("rejects malformed tool identifiers and oversized metadata maps", () => {
    expect(() =>
      parseSkillMd(
        [
          "---",
          "name: bad-tools",
          "description: Invalid tool names are rejected.",
          "allowed-tools: read_file invalid/tool",
          "---",
          "Body.",
        ].join("\n"),
      ),
    ).toThrow();

    const metadata = Array.from(
      { length: 33 },
      (_, index) => "  key-" + index + ": value",
    );

    expect(() =>
      parseSkillMd(
        [
          "---",
          "name: too-much-metadata",
          "description: Metadata remains bounded.",
          "metadata:",
          ...metadata,
          "---",
          "Body.",
        ].join("\n"),
      ),
    ).toThrow();
  });
});
