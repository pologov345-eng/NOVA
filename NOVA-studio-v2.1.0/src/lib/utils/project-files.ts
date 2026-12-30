import type { ProjectFiles } from "../../types";
import { hasUnsafeProjectPathCharacters } from "./project-file-policy";

export const PROJECT_FILE_LIMITS = {
  maxFiles: 1_000,
  maxTotalBytes: 12 * 1024 * 1024,
  maxFileBytes: 2 * 1024 * 1024,
  maxPathChars: 240,
  maxPathDepth: 24,
  maxPromptFiles: 300,
} as const;

export interface ProjectFilesStats {
  fileCount: number;
  totalBytes: number;
}

function byteLength(value: string): number {
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(value).byteLength;
  }
  return value.length;
}

export function getProjectFilesStats(files: ProjectFiles): ProjectFilesStats {
  let totalBytes = 0;
  for (const content of Object.values(files)) {
    totalBytes += byteLength(content);
  }
  return { fileCount: Object.keys(files).length, totalBytes };
}

function validateProjectPath(path: string): string | null {
  if (!path) return "file path must not be empty";
  if (hasUnsafeProjectPathCharacters(path)) {
    return "file path must not contain control characters";
  }
  if (path.length > PROJECT_FILE_LIMITS.maxPathChars) {
    return `file path is too long (max ${PROJECT_FILE_LIMITS.maxPathChars} characters): ${path}`;
  }
  const normalized = path.replace(/\\/g, "/");
  if (normalized.startsWith("/") || /^[a-zA-Z]:\//.test(normalized)) {
    return `absolute project file paths are not allowed: ${path}`;
  }
  const parts = normalized.split("/").filter(Boolean);
  if (parts.length > PROJECT_FILE_LIMITS.maxPathDepth) {
    return `file path is too deep (max ${PROJECT_FILE_LIMITS.maxPathDepth} segments): ${path}`;
  }
  if (parts.some((part) => part === "." || part === "..")) {
    return `unsafe project file path: ${path}`;
  }
  return null;
}

export function validateProjectFiles(files: ProjectFiles):
  | {
      ok: true;
      stats: ProjectFilesStats;
    }
  | {
      ok: false;
      error: string;
      stats: ProjectFilesStats;
    } {
  const entries = Object.entries(files);
  const stats: ProjectFilesStats = { fileCount: entries.length, totalBytes: 0 };

  if (entries.length > PROJECT_FILE_LIMITS.maxFiles) {
    return {
      ok: false,
      error: `Project has too many files (max ${PROJECT_FILE_LIMITS.maxFiles}).`,
      stats,
    };
  }

  for (const [path, content] of entries) {
    const pathError = validateProjectPath(path);
    if (pathError) return { ok: false, error: pathError, stats };
    if (typeof content !== "string") {
      return {
        ok: false,
        error: `Project file "${path}" must contain text content.`,
        stats,
      };
    }
    const size = byteLength(content);
    if (size > PROJECT_FILE_LIMITS.maxFileBytes) {
      return {
        ok: false,
        error: `Project file "${path}" is too large (max ${PROJECT_FILE_LIMITS.maxFileBytes} bytes).`,
        stats,
      };
    }
    stats.totalBytes += size;
    if (stats.totalBytes > PROJECT_FILE_LIMITS.maxTotalBytes) {
      return {
        ok: false,
        error: `Project files are too large in total (max ${PROJECT_FILE_LIMITS.maxTotalBytes} bytes).`,
        stats,
      };
    }
  }

  return { ok: true, stats };
}

/** Discard malformed persisted entries before any renderer or prompt
 * projection can assume that ProjectFiles contains text. Valid records retain
 * their original object identity to avoid unnecessary store updates. */
export function normalizeProjectFiles(value: unknown): ProjectFiles {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const entries = Object.entries(value);
  const files: ProjectFiles = {};
  let totalBytes = 0;
  let changed = false;

  for (const [path, content] of entries) {
    if (
      typeof content !== "string" ||
      validateProjectPath(path) !== null ||
      Object.keys(files).length >= PROJECT_FILE_LIMITS.maxFiles
    ) {
      changed = true;
      continue;
    }
    const size = byteLength(content);
    if (
      size > PROJECT_FILE_LIMITS.maxFileBytes ||
      totalBytes + size > PROJECT_FILE_LIMITS.maxTotalBytes
    ) {
      changed = true;
      continue;
    }
    files[path] = content;
    totalBytes += size;
  }

  return !changed && entries.length === Object.keys(files).length
    ? (value as ProjectFiles)
    : files;
}

export function buildProjectFilesPromptListing(files: ProjectFiles): string {
  const paths = Object.keys(files).sort();
  if (paths.length === 0) return "\n\nThe project is empty - no files yet.";

  const shown = paths.slice(0, PROJECT_FILE_LIMITS.maxPromptFiles);
  const hidden = paths.length - shown.length;
  const header =
    hidden > 0
      ? `\n\nCurrent project files (${paths.length}, showing first ${shown.length}):\n`
      : "\n\nCurrent project files:\n";
  const suffix =
    hidden > 0
      ? `\n- ... ${hidden} more files omitted from prompt; use list_files/search_in_files for the full tree.`
      : "";
  const quotedPaths = shown.map((path) => {
    const quoted = JSON.stringify(path);
    return quoted.replace(
      /[\u007f-\u009f\u2028\u2029]/gu,
      (character) =>
        `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
    );
  });
  return header + quotedPaths.map((path) => `- ${path}`).join("\n") + suffix + buildProjectRepoMap(files);
}


/** A small, dependency-free repository map inspired by Aider's repo-map idea.
 * It extracts exported declarations and ranks files by local import relationships.
 * This is a bounded prompt hint, not a full parser or a security boundary. */
export const PROJECT_REPO_MAP_MAX_CHARS = 3_600;

function sourceSymbols(content: string): string[] {
  const symbols = new Set<string>();
  const declaration =
    /^\s*export\s+(?:declare\s+)?(?:default\s+)?(?:async\s+)?(?:abstract\s+)?(?:function|class|interface|type|enum|const|let|var)\s+([A-Za-z_$][\w$]*)/gm;
  for (const match of content.matchAll(declaration)) symbols.add(match[1]);
  return [...symbols].sort((left, right) => left.localeCompare(right));
}

function resolveRelativeSourceImport(
  fromPath: string,
  specifier: string,
  knownPaths: Set<string>,
): string | undefined {
  if (!specifier.startsWith(".")) return undefined;
  const segments = fromPath.split("/");
  segments.pop();
  for (const part of specifier.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (segments.length === 0) return undefined;
      segments.pop();
    } else {
      segments.push(part);
    }
  }
  const base = segments.join("/");
  const candidates = [
    base,
    ...[".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"].map(
      (extension) => base + extension,
    ),
    ...["index.ts", "index.tsx", "index.js", "index.jsx"].map(
      (name) => base + "/" + name,
    ),
  ];
  return candidates.find((candidate) => knownPaths.has(candidate));
}

/** Return a bounded, local-only symbol/import map. No source bodies or secrets
 * are copied into the map; only validated paths and identifier names appear. */
export function buildProjectRepoMap(
  files: ProjectFiles,
  maxChars = PROJECT_REPO_MAP_MAX_CHARS,
): string {
  const sourcePaths = Object.keys(files)
    .filter((path) => /\.(?:[cm]?[jt]sx?)$/i.test(path))
    .sort((left, right) => left.localeCompare(right));
  if (sourcePaths.length === 0 || maxChars <= 0) return "";

  const knownPaths = new Set(sourcePaths);
  const imports = new Map<string, string[]>();
  const symbols = new Map<string, string[]>();
  for (const path of sourcePaths) {
    const dependencies = new Set<string>();
    const importPattern = /\bfrom\s*["']([^"']+)["']|\bimport\s*\(["']([^"']+)["']\)/g;
    for (const match of files[path].matchAll(importPattern)) {
      const resolved = resolveRelativeSourceImport(
        path,
        match[1] ?? match[2],
        knownPaths,
      );
      if (resolved && resolved !== path) dependencies.add(resolved);
    }
    imports.set(path, [...dependencies]);
    symbols.set(path, sourceSymbols(files[path]).slice(0, 10));
  }

  // Bounded PageRank-style propagation: widely imported modules rise above
  // isolated files, while cycles cannot grow without bound.
  let scores = new Map(sourcePaths.map((path) => [path, 1]));
  for (let iteration = 0; iteration < 6; iteration += 1) {
    const next = new Map(sourcePaths.map((path) => [path, 1]));
    for (const [from, targets] of imports) {
      if (targets.length === 0) continue;
      const contribution = (scores.get(from) ?? 1) / targets.length;
      for (const target of targets) {
        next.set(target, (next.get(target) ?? 1) + contribution);
      }
    }
    scores = next;
  }

  const ranked = sourcePaths
    .filter((path) => (symbols.get(path)?.length ?? 0) > 0)
    .sort(
      (left, right) =>
        (scores.get(right) ?? 0) - (scores.get(left) ?? 0) ||
        left.localeCompare(right),
    );
  if (ranked.length === 0) return "";

  const lines = [
    "",
    "",
    "Repository symbol map (local static index; import-connected files ranked first):",
  ];
  for (const path of ranked) {
    const names = symbols.get(path) ?? [];
    const dependencyCount = imports.get(path)?.length ?? 0;
    const line =
      "- " +
      JSON.stringify(path) +
      (names.length ? ": " + names.join(", ") : "") +
      (dependencyCount ? " [imports " + dependencyCount + "]" : "");
    const candidate = [...lines, line].join("\n");
    if (candidate.length > maxChars) break;
    lines.push(line);
  }
  if (lines.length === 3) return "";
  return lines.join("\n");
}
