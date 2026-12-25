import {
  collectDelegatedEdits,
  delegatedWriteError,
  validateDelegatedWritePaths,
} from "./delegated-edits";
import { CANCELLED_TOOL_OUTPUT_KIND } from "../run-guard";
import { sanitizeToolExecutionOutputForHistory } from "../../utils/message-security";
import type { ToolSet } from "ai";
import { isProviderRequestFailure, WebAppGenerator } from "../generator";
import { aggregateModelUsage } from "../model-usage";
import { classifyGenerationError } from "../generation-error";
import type {
  DispatchSubagentResult,
  GeneratorEvents,
  GenerationBackend,
  GeneratorOptions,
  ProjectFiles,
  GenerateResult,
} from "../generator-types";
import type { LocalToolAnnotations } from "../../local-agent/types";
import { BUILTIN_TOOLS, BUILTIN_WRITE_TOOL_NAMES } from "../tools-schema";
import type { ApiType } from "../provider";
import { useSubagentStore } from "../../../store/subagent";
import { useModelUsageLedgerStore, waitForModelUsageLedgerHydration } from "../../../store/model-usage-ledger";
import { useTaskJournalStore, waitForTaskJournalHydration } from "../../../store/task-journal";
import {
  recordProviderConnectionFailure,
  recordProviderConnectionSuccess,
  selectProviderForTask,
} from "../provider-router";
import { shouldAttemptAutomaticProviderFailover } from "../provider-failover";
import type {
  ApiProviderConnection,
  ProviderConnectionFailureKind,
  ProviderRouterSettings,
} from "../provider-router";
import { filterToolSet } from "../../tools/tool-set-utils";
import type { SkillActiveContext } from "../../skills/active-context";
import { SUBAGENT_BUILTIN_TOOL_NAMES, getSubagentByName } from "./registry";
import type { SubagentDefinition, SubagentToolResult } from "./types";
import {
  SUBAGENT_LIMITS,
  limitSubagentEvents,
  normalizeSubagentTask,
  truncateSubagentText,
} from "./limits";

export interface ParentApiConfig {
  apiType: ApiType;
  apiBaseUrl: string;
  apiKey: string;
  model: string;
}

export interface RunSubagentOpts {
  name: string;
  task: string;
  writePaths?: readonly string[];
  authorizeWrite?: (name: string, args: unknown) => Promise<void>;
  files: ProjectFiles;
  signal: AbortSignal;
  toolCallId: string;
  conversationId?: string;
  parentApiConfig: ParentApiConfig;
  resolveApiKey?: GeneratorOptions["resolveApiKey"];
  /** Current saved connections; lets each child choose a model for its own task. */
  providerRouterSettings?: ProviderRouterSettings;
  parentCustomToolSet: ToolSet;
  parentCombinedToolHandler: NonNullable<GeneratorOptions["customToolHandler"]>;
  parentCustomSystemPrompt: string;
  parentForcedSkillsPrompt: string;
  parentSkillContext: SkillActiveContext | null;
  additionalToolNames: ReadonlySet<string>;
  additionalToolAnnotations?: ReadonlyMap<string, LocalToolAnnotations>;
  createGenerator?: (
    options: GeneratorOptions,
    events: GeneratorEvents,
  ) => GenerationBackend | Promise<GenerationBackend>;
}

export interface CreateDispatcherOpts {
  getApiConfig: () => ParentApiConfig;
  getResolveApiKey?: () => GeneratorOptions["resolveApiKey"];
  getProviderRouterSettings?: () => ProviderRouterSettings;
  getCustomToolSet: () => ToolSet;
  getCombinedToolHandler: () => NonNullable<
    GeneratorOptions["customToolHandler"]
  >;
  getCustomSystemPrompt: () => string;
  getForcedSkillsPrompt: () => string;
  getSkillContextSnapshot?: () => SkillActiveContext | null;
  /** Explicitly approved read-only external tools (currently MCP). */
  getAdditionalToolNames?: () => ReadonlySet<string>;
  getAdditionalToolAnnotations?: () => ReadonlyMap<
    string,
    LocalToolAnnotations
  >;
  createGenerator?: RunSubagentOpts["createGenerator"];
}

export function buildSubagentSystemPrompt(
  basePrompt: string,
  customSystemPrompt: string,
  mandatorySkillsPrompt: string,
): string {
  return basePrompt + customSystemPrompt + mandatorySkillsPrompt;
}

type WritePolicy = "readonly" | "scopedWrite";

function effectiveSubagentWhitelist(
  def: SubagentDefinition,
  policy: WritePolicy,
  additionalToolNames: ReadonlySet<string> = new Set(),
): Set<string> {
  const whitelist = new Set(def.toolWhitelist);
  if (policy === "readonly") {
    for (const name of BUILTIN_WRITE_TOOL_NAMES) whitelist.delete(name);
  }
  for (const name of additionalToolNames) whitelist.add(name);
  return whitelist;
}

function buildSubagentToolSet(
  whitelist: ReadonlySet<string>,
  parentCustomToolSet: ToolSet,
): ToolSet {
  const builtins = filterToolSet(
    BUILTIN_TOOLS,
    (name) => SUBAGENT_BUILTIN_TOOL_NAMES.has(name) && whitelist.has(name),
  );
  const customs = filterToolSet(parentCustomToolSet, (name) =>
    whitelist.has(name),
  );
  return { ...builtins, ...customs };
}

function wrapHandlerWithWhitelist(
  parentHandler: NonNullable<GeneratorOptions["customToolHandler"]>,
  whitelist: ReadonlySet<string>,
): NonNullable<GeneratorOptions["customToolHandler"]> {
  return async (name, args, context) => {
    if (!whitelist.has(name)) {
      return `Error: tool "${name}" is not available to this subagent. Available: ${[...whitelist].join(", ")}.`;
    }
    return parentHandler(name, args, context);
  };
}

function resolveApiConfig(
  parent: ParentApiConfig,
  override: SubagentDefinition["modelOverride"],
): ParentApiConfig {
  if (!override) return parent;
  return {
    apiType: override.apiType ?? parent.apiType,
    apiBaseUrl: override.apiBaseUrl ?? parent.apiBaseUrl,
    apiKey: override.apiKey ?? parent.apiKey,
    model: override.model ?? parent.model,
  };
}

export async function runSubagent(
  opts: RunSubagentOpts,
): Promise<DispatchSubagentResult> {
  const def = getSubagentByName(opts.name);
  const store = useSubagentStore.getState();
  const checkedTask = normalizeSubagentTask(opts.task);

  if (!def) {
    const failure: SubagentToolResult = {
      ok: false,
      subagent: opts.name,
      task: checkedTask.ok
        ? checkedTask.task
        : truncateSubagentText(opts.task, SUBAGENT_LIMITS.maxTaskChars),
      status: "failed",
      text: "",
      events: [],
      durationMs: 0,
      error: `Unknown subagent "${opts.name}". Pick one of the listed names.`,
    };
    return { text: JSON.stringify(failure) };
  }

  if (!checkedTask.ok) {
    const failure: SubagentToolResult = {
      ok: false,
      subagent: def.name,
      task: "",
      status: "failed",
      text: "",
      events: [],
      durationMs: 0,
      error: checkedTask.error,
    };
    return { text: JSON.stringify(failure) };
  }

  await waitForTaskJournalHydration();
  const runId = store.init(opts.toolCallId, def.name, checkedTask.task);
  const journalTaskId = opts.conversationId
    ? `${opts.conversationId}:subagent:${runId}`
    : undefined;
  if (journalTaskId) {
    useTaskJournalStore.getState().startTask({
      id: journalTaskId,
      conversationId: opts.conversationId!,
      kind: "subagent",
      label: def.name,
      externalId: opts.toolCallId,
    });
  }
  const finishJournal = (status: "completed" | "failed" | "aborted" | "needs_attention") => {
    if (journalTaskId) useTaskJournalStore.getState().finishTask(journalTaskId, status);
  };
  const startedAt = Date.now();

  let settled = false;
  let pendingUpdates: Array<{ kind: "text" | "thinking"; text: string }> = [];
  let flushTimer: ReturnType<typeof setTimeout> | undefined;
  const currentProgress = () => {
    const progress = useSubagentStore.getState().progress[opts.toolCallId];
    return progress?.runId === runId ? progress : undefined;
  };
  const eventsSnapshot = () =>
    limitSubagentEvents(currentProgress()?.events ?? []);
  const isCurrentRun = () => {
    return !settled && currentProgress()?.status === "running";
  };
  const flushPending = () => {
    if (flushTimer !== undefined) clearTimeout(flushTimer);
    flushTimer = undefined;
    if (!isCurrentRun()) {
      pendingUpdates = [];
      return;
    }
    const updates = pendingUpdates;
    pendingUpdates = [];
    for (const update of updates) {
      if (update.kind === "text") {
        useSubagentStore
          .getState()
          .appendText(opts.toolCallId, update.text, runId);
      } else {
        useSubagentStore
          .getState()
          .appendThinking(opts.toolCallId, update.text, runId);
      }
    }
  };
  const scheduleFlush = () => {
    if (flushTimer || settled) return;
    flushTimer = setTimeout(flushPending, 16);
  };
  const settleLiveProgress = () => {
    flushPending();
    settled = true;
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = undefined;
  };

  if (opts.signal.aborted) {
    settleLiveProgress();
    finishJournal("aborted");
    store.markStatus(opts.toolCallId, "aborted", "Aborted before start", runId);
    const aborted: SubagentToolResult = {
      ok: false,
      subagent: def.name,
      task: checkedTask.task,
      status: "aborted",
      text: "",
      events: [],
      durationMs: 0,
      error: "Aborted before start",
    };
    return { text: JSON.stringify(aborted) };
  }

  const policy: WritePolicy = def.writePolicy ?? "readonly";
  const whitelist = effectiveSubagentWhitelist(
    def,
    policy,
    policy === "readonly" ? opts.additionalToolNames : new Set(),
  );
  const toolSet = buildSubagentToolSet(
    whitelist,
    policy === "readonly" ? opts.parentCustomToolSet : {},
  );
  const wrappedHandler = wrapHandlerWithWhitelist(
    opts.parentCombinedToolHandler,
    whitelist,
  );
  let apiConfig = resolveApiConfig(opts.parentApiConfig, def.modelOverride);
  let resolveApiKey = opts.resolveApiKey;
  let selectedProviderConnection: ApiProviderConnection | undefined;

  // A role-pinned model override is deliberate and remains authoritative.
  // Otherwise route the child task independently using the same connected
  // providers as the parent chat (research and coding may need different models).
  if (!def.modelOverride && opts.providerRouterSettings) {
    try {
      const route = await selectProviderForTask({
        settings: opts.providerRouterSettings,
        prompt: `${def.name}\n${checkedTask.task}`,
        signal: opts.signal,
      });
      opts.signal.throwIfAborted();
      if (route) {
        selectedProviderConnection = route.connection;
        apiConfig = {
          apiType: route.connection.apiType,
          apiBaseUrl: route.connection.apiBaseUrl,
          apiKey: route.connection.apiKey,
          model: route.model,
        };
        resolveApiKey =
          route.connection.authMode === "kiloOAuth"
            ? async () => (await import("../kilo-oauth")).getKiloOAuthAccessToken()
            : undefined;
      }
    } catch (error) {
      const isAbort =
        (error as { name?: string })?.name === "AbortError" || opts.signal.aborted;
      const message =
        (error as { message?: string })?.message ?? "Provider routing failed";
      settleLiveProgress();
      finishJournal(isAbort ? "aborted" : "failed");
      store.markStatus(
        opts.toolCallId,
        isAbort ? "aborted" : "failed",
        isAbort ? undefined : message,
        runId,
      );
      const failure: SubagentToolResult = {
        ok: false,
        subagent: def.name,
        task: checkedTask.task,
        status: isAbort ? "aborted" : "failed",
        text: "",
        events: [],
        durationMs: Date.now() - startedAt,
        error: isAbort ? "Aborted" : truncateSubagentText(message, SUBAGENT_LIMITS.maxErrorChars),
      };
      return { text: JSON.stringify(failure) };
    }
  }

  const effectiveSystemPrompt = buildSubagentSystemPrompt(
    def.systemPrompt,
    opts.parentCustomSystemPrompt,
    opts.parentForcedSkillsPrompt,
  );
  // A child request is replayable only until it exposes text, calls a tool,
  // invokes a provider-owned tool, or changes the delegated project files.
  let hasObservableOutput = false;

  const events: GeneratorEvents = {
    onModelResolved: () => {
      if (isCurrentRun()) {
        hasObservableOutput = true;
        if (journalTaskId) {
          useTaskJournalStore.getState().setPhase(journalTaskId, "executing");
          useTaskJournalStore.getState().recordEvent(journalTaskId, { kind: "model_selected" });
        }
      }
    },
    onText: (delta) => {
      if (!isCurrentRun()) return;
      hasObservableOutput = true;
      if (journalTaskId) useTaskJournalStore.getState().setPhase(journalTaskId, "executing");
      const last = pendingUpdates.at(-1);
      if (last?.kind === "text") last.text += delta;
      else pendingUpdates.push({ kind: "text", text: delta });
      scheduleFlush();
    },
    onThinking: (delta) => {
      if (!isCurrentRun()) return;
      hasObservableOutput = true;
      if (journalTaskId) useTaskJournalStore.getState().setPhase(journalTaskId, "executing");
      const last = pendingUpdates.at(-1);
      if (last?.kind === "thinking") last.text += delta;
      else pendingUpdates.push({ kind: "thinking", text: delta });
      scheduleFlush();
    },
    onProviderToolCall: () => {
      if (isCurrentRun()) hasObservableOutput = true;
    },
    onToolCall: (name, innerId) => {
      if (!isCurrentRun()) return;
      hasObservableOutput = true;
      flushPending();
      useSubagentStore
        .getState()
        .addToolCall(opts.toolCallId, name, innerId, runId);
      if (journalTaskId) {
        useTaskJournalStore.getState().setPhase(journalTaskId, "executing");
        useTaskJournalStore.getState().recordEvent(journalTaskId, {
          kind: "tool_started",
          toolName: name,
        });
      }
    },
    onRetry: (attempt, maxAttempts, error) => {
      if (!isCurrentRun()) return;
      flushPending();
      useSubagentStore
        .getState()
        .recordRetry(
          opts.toolCallId,
          attempt,
          maxAttempts,
          error.message,
          runId,
        );
      if (journalTaskId) useTaskJournalStore.getState().recordEvent(journalTaskId, { kind: "retry" });
    },
    onLocalCliStatus: (status) => {
      if (!isCurrentRun()) return;
      flushPending();
      useSubagentStore
        .getState()
        .recordActivity(
          opts.toolCallId,
          "status",
          status.message || status.state,
          undefined,
          runId,
        );
    },
    onLocalCliWarning: (message) => {
      if (!isCurrentRun()) return;
      flushPending();
      useSubagentStore
        .getState()
        .recordActivity(opts.toolCallId, "warning", message, undefined, runId);
    },
    onToolResult: (name, args, result, innerId, output) => {
      if (!isCurrentRun()) return;
      hasObservableOutput = true;
      flushPending();
      const safeOutput = sanitizeToolExecutionOutputForHistory(
        name,
        args,
        output ?? { text: String(result ?? "") },
      );
      useSubagentStore
        .getState()
        .addToolCall(opts.toolCallId, name, innerId, runId);
      useSubagentStore
        .getState()
        .setToolResult(
          opts.toolCallId,
          innerId,
          safeOutput?.text ?? "",
          safeOutput,
          output?.structuredContent &&
            typeof output.structuredContent === "object" &&
            "kind" in output.structuredContent &&
            output.structuredContent.kind === CANCELLED_TOOL_OUTPUT_KIND
            ? "aborted"
            : undefined,
          runId,
        );
      if (journalTaskId) {
        useTaskJournalStore.getState().recordEvent(journalTaskId, {
          kind: "tool_completed",
          toolName: name,
          success: output?.isError !== true,
        });
        useTaskJournalStore.getState().setPhase(journalTaskId, "executing");
      }
    },
    onFileChange: () => {
      if (isCurrentRun()) {
        hasObservableOutput = true;
        if (journalTaskId) useTaskJournalStore.getState().recordEvent(journalTaskId, { kind: "project_changed" });
      }
    },
    onTemplateChange: () => {
      if (isCurrentRun()) {
        hasObservableOutput = true;
        if (journalTaskId) useTaskJournalStore.getState().recordEvent(journalTaskId, { kind: "project_changed" });
      }
    },
    onDependenciesChange: () => {
      if (isCurrentRun()) {
        hasObservableOutput = true;
        if (journalTaskId) useTaskJournalStore.getState().recordEvent(journalTaskId, { kind: "project_changed" });
      }
    },
    onError: () => {
      // Caught by outer try/catch.
    },
  };

  const generatorOptions: GeneratorOptions = {
    conversationId: opts.conversationId,
    apiType: apiConfig.apiType,
    apiBaseUrl: apiConfig.apiBaseUrl,
    apiKey: apiConfig.apiKey,
    model: apiConfig.model,
    resolveApiKey,
    systemPrompt: effectiveSystemPrompt,
    initialFiles: opts.files,
    maxIterations: def.maxIterations,
    stream: true,
    tools: toolSet,
    customTools: {},
    customToolHandler: wrappedHandler,
    executionMode: "subagent",
    subagentWritePaths: policy === "scopedWrite" ? opts.writePaths : undefined,
    authorizeToolCall:
      policy === "scopedWrite"
        ? async (name, args) => {
            if (name !== "write_file" && name !== "patch_file") return;
            const restriction = delegatedWriteError(
              name,
              args,
              opts.writePaths ?? [],
              opts.files,
            );
            if (restriction) return restriction;
            if (!opts.authorizeWrite)
              return "The parent write authority is unavailable.";
            await opts.authorizeWrite(name, args);
          }
        : undefined,
    allowedMcpAliases:
      policy === "readonly" ? opts.additionalToolNames : new Set(),
    localToolAnnotations: opts.additionalToolAnnotations,
    initialSkillContext: opts.parentSkillContext,
    // Subagents do not get user interaction or plan-mode tools.
    thinking: false,
  };

  let inner: GenerationBackend | undefined;
  let usageMessages: GenerateResult["messages"] | undefined;
  let providerFailureAlreadyRecorded = false;
  const onAbort = () => {
    settleLiveProgress();
    finishJournal("aborted");
    useSubagentStore
      .getState()
      .markStatus(opts.toolCallId, "aborted", undefined, runId);
    inner?.abort();
  };
  const maxResultLength = def.maxResultLength ?? 4000;

  try {
    if (policy === "scopedWrite")
      validateDelegatedWritePaths(opts.writePaths, opts.files);
    opts.signal.addEventListener("abort", onAbort, { once: true });
    inner = opts.createGenerator
      ? await opts.createGenerator(generatorOptions, events)
      : new WebAppGenerator(generatorOptions, events);
    if (opts.signal.aborted) inner.abort();
    opts.signal.throwIfAborted();
    const generationPrompt =
      policy === "scopedWrite"
        ? `${checkedTask.task}\n\nYour exclusive writePaths: ${JSON.stringify(opts.writePaths)}`
        : checkedTask.task;
    let innerResult: GenerateResult;
    try {
      innerResult = await inner.generate(generationPrompt);
      usageMessages = innerResult.messages;
    } catch (requestError) {
      const failedConnection = selectedProviderConnection;
      const failure = isProviderRequestFailure(requestError)
        ? classifyGenerationError(requestError)
        : null;
      let failureKind: ProviderConnectionFailureKind | null = null;
      if (failure?.kind === "auth") failureKind = "auth";
      else if (failure?.kind === "network" || failure?.status === 408) failureKind = "network";
      else if (failure?.status === 429) failureKind = "rate_limit";
      else if ((failure?.status ?? 0) >= 500) failureKind = "server";

      if (failedConnection && failureKind) {
        recordProviderConnectionFailure(failedConnection, failureKind);
        providerFailureAlreadyRecorded = true;
      }

      const routerSettings = opts.providerRouterSettings;
      if (
        !failedConnection ||
        !routerSettings ||
        !shouldAttemptAutomaticProviderFailover({
          runtime: routerSettings.runtime,
          modelSelectionMode: routerSettings.modelSelectionMode,
          failureKind,
          hasObservableOutput,
          isInternalRun: false,
        })
      ) {
        throw requestError;
      }

      let fallbackRoute;
      try {
        fallbackRoute = await selectProviderForTask({
          settings: routerSettings,
          prompt: `${def.name}\n${checkedTask.task}`,
          signal: opts.signal,
        });
        opts.signal.throwIfAborted();
      } catch (routingError) {
        if (
          opts.signal.aborted ||
          (routingError as { name?: string })?.name === "AbortError"
        ) {
          throw routingError;
        }
        // Keep the real provider request error when no eligible backup exists.
        throw requestError;
      }

      if (!fallbackRoute || fallbackRoute.connection.id === failedConnection.id) {
        throw requestError;
      }

      selectedProviderConnection = fallbackRoute.connection;
      providerFailureAlreadyRecorded = false;
      generatorOptions.apiType = fallbackRoute.connection.apiType;
      generatorOptions.apiBaseUrl = fallbackRoute.connection.apiBaseUrl;
      generatorOptions.apiKey = fallbackRoute.connection.apiKey;
      generatorOptions.model = fallbackRoute.model;
      generatorOptions.resolveApiKey =
        fallbackRoute.connection.authMode === "kiloOAuth"
          ? async () => (await import("../kilo-oauth")).getKiloOAuthAccessToken()
          : undefined;

      inner = opts.createGenerator
        ? await opts.createGenerator(generatorOptions, events)
        : new WebAppGenerator(generatorOptions, events);
      if (opts.signal.aborted) inner.abort();
      opts.signal.throwIfAborted();
      // The guard is deliberately not reset here: it was false at entry to
      // failover and remains false because no externally visible work escaped.
      innerResult = await inner.generate(generationPrompt);
      usageMessages = innerResult.messages;
    }
    if (selectedProviderConnection && !innerResult.aborted) {
      // A completed child request also proves the selected connection is healthy.
      recordProviderConnectionSuccess(selectedProviderConnection);
    }
    flushPending();
    const receivedText = opts.signal.aborted
      ? (currentProgress()?.text ?? "")
      : innerResult.text || "";
    useSubagentStore
      .getState()
      .setFinalText(opts.toolCallId, receivedText, runId);
    const finalText = receivedText.slice(0, maxResultLength);

    if (innerResult.aborted || opts.signal.aborted) {
      settleLiveProgress();
      finishJournal("aborted");
      useSubagentStore
        .getState()
        .markStatus(opts.toolCallId, "aborted", undefined, runId);
      const aborted: SubagentToolResult = {
        ok: false,
        subagent: def.name,
        task: checkedTask.task,
        status: "aborted",
        text: finalText,
        events: eventsSnapshot(),
        durationMs: Date.now() - startedAt,
        error: "Aborted",
      };
      return { text: JSON.stringify(aborted) };
    }

    const budgetError = innerResult.maxIterationsReached
      ? "The subagent reached its explicitly configured iteration limit before completing."
      : undefined;
    if (budgetError) finishJournal("needs_attention");
    else if (policy !== "scopedWrite") finishJournal("completed");
    else if (journalTaskId) useTaskJournalStore.getState().setPhase(journalTaskId, "finalizing");
    const status = budgetError ? "failed" : "done";
    settleLiveProgress();
    if (policy === "readonly" || budgetError)
      useSubagentStore
        .getState()
        .markStatus(opts.toolCallId, status, budgetError, runId);
    const result: SubagentToolResult = {
      ok: !budgetError,
      subagent: def.name,
      task: checkedTask.task,
      status,
      text: finalText,
      events: eventsSnapshot(),
      durationMs: Date.now() - startedAt,
      ...(budgetError ? { error: budgetError } : {}),
    };
    if (policy === "scopedWrite" && !budgetError) {
      const edits = collectDelegatedEdits(
        opts.files,
        inner.getFiles(),
        opts.writePaths ?? [],
      );
      let completed = false;
      return {
        text: JSON.stringify(result),
        edits,
        complete: (error) => {
          if (completed) return JSON.stringify(result);
          completed = true;
          let status: SubagentToolResult["status"] = "done";
          if (opts.signal.aborted) status = "aborted";
          else if (error) status = "failed";
          result.status = status;
          result.durationMs = Date.now() - startedAt;
          result.ok = status === "done";
          result.error = error;
          if (result.ok && edits.length)
            result.text += `\n\nMerged files: ${edits.map((edit) => edit.path).join(", ")}`;
          useSubagentStore
            .getState()
            .setFinalText(opts.toolCallId, result.text, runId);
          useSubagentStore
            .getState()
            .markStatus(opts.toolCallId, status, error, runId);
          finishJournal(status === "done" ? "completed" : status === "aborted" ? "aborted" : "failed");
          return JSON.stringify(result);
        },
      };
    }
    return { text: JSON.stringify(result) };
  } catch (err) {
    const isAbort =
      (err as { name?: string })?.name === "AbortError" || opts.signal.aborted;
    if (
      selectedProviderConnection &&
      isProviderRequestFailure(err) &&
      !providerFailureAlreadyRecorded
    ) {
      const failure = classifyGenerationError(err);
      let failureKind: ProviderConnectionFailureKind | null = null;
      if (failure.kind === "auth") failureKind = "auth";
      else if (failure.kind === "network" || failure.status === 408) failureKind = "network";
      else if (failure.status === 429) failureKind = "rate_limit";
      else if ((failure.status ?? 0) >= 500) failureKind = "server";
      if (failureKind) {
        recordProviderConnectionFailure(selectedProviderConnection, failureKind);
      }
    }
    const status = isAbort ? "aborted" : "failed";
    finishJournal(isAbort ? "aborted" : "failed");
    const message =
      (err as { message?: string })?.message ?? "Unknown subagent error";
    settleLiveProgress();
    const textSnapshot = currentProgress()?.text ?? "";
    useSubagentStore
      .getState()
      .markStatus(
        opts.toolCallId,
        status,
        isAbort ? undefined : message,
        runId,
      );
    const failure: SubagentToolResult = {
      ok: false,
      subagent: def.name,
      task: checkedTask.task,
      status,
      text: textSnapshot.slice(0, maxResultLength),
      events: eventsSnapshot(),
      durationMs: Date.now() - startedAt,
      error: isAbort
        ? "Aborted"
        : truncateSubagentText(message, SUBAGENT_LIMITS.maxErrorChars),
    };
    return { text: JSON.stringify(failure) };
  } finally {
    try {
      if (journalTaskId) {
        const usage = aggregateModelUsage(
          usageMessages ?? inner?.getMessages() ?? [],
        );
        if (usage.requests > 0) {
          await waitForModelUsageLedgerHydration();
          useModelUsageLedgerStore
            .getState()
            .recordSubagentUsage(journalTaskId, usage);
          useTaskJournalStore.getState().recordUsage(journalTaskId, usage);
        }
      }
    } catch {
      // Usage is diagnostic telemetry and must never change a subagent outcome.
    }
    settleLiveProgress();
    opts.signal.removeEventListener("abort", onAbort);
  }
}

export function createSubagentDispatcher(
  opts: CreateDispatcherOpts,
): NonNullable<GeneratorOptions["dispatchSubagent"]> {
  return (
    name,
    task,
    files,
    signal,
    toolCallId,
    conversationId,
    writePaths,
    authorizeWrite,
  ) =>
    runSubagent({
      name,
      task,
      files,
      signal,
      toolCallId,
      conversationId,
      writePaths,
      authorizeWrite,
      parentApiConfig: opts.getApiConfig(),
      resolveApiKey: opts.getResolveApiKey?.(),
      providerRouterSettings: opts.getProviderRouterSettings?.(),
      parentCustomToolSet: opts.getCustomToolSet(),
      parentCombinedToolHandler: opts.getCombinedToolHandler(),
      parentCustomSystemPrompt: opts.getCustomSystemPrompt(),
      parentForcedSkillsPrompt: opts.getForcedSkillsPrompt(),
      parentSkillContext: opts.getSkillContextSnapshot?.() ?? null,
      additionalToolNames: opts.getAdditionalToolNames?.() ?? new Set(),
      additionalToolAnnotations: opts.getAdditionalToolAnnotations?.(),
      createGenerator: opts.createGenerator,
    });
}
