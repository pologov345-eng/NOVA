// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_TITLE, useConversationStore } from "../store/conversation";
import { useSnapshotStore } from "../store/snapshot";
import { useInteractiveStore } from "../store/interactive";
import { useTaskJournalStore, waitForTaskJournalHydration } from "../store/task-journal";
import { useModelUsageLedgerStore, waitForModelUsageLedgerHydration } from "../store/model-usage-ledger";
import { useSettingsStore } from "../store/settings";
import { createSkillActiveContext } from "../lib/skills/active-context";
import type { Message, ProjectFiles, GenerateResult } from "../lib/ai/generator-types";
import type { ToolSet } from "ai";
import { useGenerator } from "./useGenerator";

const generateSmartTitle = vi.hoisted(() => vi.fn());
const utilityGenerateTextMock = vi.hoisted(() => vi.fn());
const createOpenAIGeneratorMock = vi.hoisted(() => vi.fn());
const generateBackendMock = vi.hoisted(() => vi.fn());
const isSkillsAvailableMock = vi.hoisted(() => vi.fn(() => true));
const prepareForcedSkillsMock = vi.hoisted(() => vi.fn(async (_ids: string[]) => []));
const getSkillRegistryMock = vi.hoisted(() => vi.fn(async () => ({
  getAutoEnabled: () => [],
  prepareForcedSkills: prepareForcedSkillsMock,
})));

vi.mock("ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("ai")>();
  return { ...actual, generateText: utilityGenerateTextMock };
});
vi.mock("../lib/utils/smart-title", () => ({ generateSmartTitle }));
vi.mock("../lib/ai/client", () => ({
  createOpenAIGenerator: createOpenAIGeneratorMock,
}));
vi.mock("../lib/skills/fs", () => ({
  isSkillsAvailable: isSkillsAvailableMock,
}));
vi.mock("../lib/skills/instance", () => ({
  getSkillRegistry: getSkillRegistryMock,
}));
vi.mock("../lib/skills/tool-handler", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/skills/tool-handler")>();
  return {
    ...actual,
    // useGenerator builds tool handlers during setup even when the lifecycle
    // tests only exercise optimistic message preparation. Provide the required
    // factory explicitly so the mock keeps the same module contract.
    createSkillToolHandler: vi.fn(() => async () => ""),
    buildSkillsPromptSection: () => "",
    buildForcedSkillsPromptSection: () => "",
  };
});

function createLifecycleTestBackend(initialFiles: ProjectFiles = {}) {
  let files = { ...initialFiles };
  let messages: Message[] = [];
  let customTools: ToolSet = {};
  const skillContext = createSkillActiveContext();
  const result = (): GenerateResult => ({
    files: { ...files },
    messages: [...messages],
    text: "",
    aborted: false,
    maxIterationsReached: false,
  });
  return {
    id: "lifecycle-test-generator",
    getFiles: () => files,
    setFiles: (next: ProjectFiles) => { files = { ...next }; },
    getMessages: () => messages,
    resetMessages: () => { messages = []; },
    syncMessages: (next: Message[]) => { messages = [...next]; },
    setSystemPromptSuffix: (_suffix: string) => {},
    setUntrustedReferenceContext: (_reference: string) => {},
    setTools: (_tools: ToolSet) => {},
    setReadOnlyMode: (_readOnly: boolean) => {},
    setReadOnlyPolicyLock: (_locked: boolean) => {},
    setExecutionMode: (_mode: string) => {},
    setAllowedMcpAliases: (_aliases: ReadonlySet<string>) => {},
    setLocalToolAnnotations: (_annotations: ReadonlyMap<string, unknown>) => {},
    setNativeSearchAllowed: (_allowed: boolean) => {},
    setConversationContextAllowed: (_allowed: boolean) => {},
    getSkillContext: () => skillContext,
    getRunContext: () => ({
      runId: "lifecycle-test-run",
      conversationId: undefined,
      mode: "chat",
      platform: "web",
      runtime: "api",
      allowedMcpAliases: new Set<string>(),
      activeSkillIds: new Set<string>(),
      approvedSkillScriptHashes: new Set<string>(),
      policyVersion: "test",
    }),
    getCustomToolSet: () => customTools,
    setCustomToolSet: (next: ToolSet) => { customTools = next; },
    setSystemPrompt: (_prompt: string) => {},
    setCustomTools: (_tools: ToolSet) => {},
    abort: () => {},
    retry: async () => result(),
    generate: async (prompt?: string) => generateBackendMock(prompt, result()),
  };
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("useGenerator optimistic request lifecycle", () => {
  beforeEach(async () => {
    await waitForTaskJournalHydration();
    await waitForModelUsageLedgerHydration();
    useTaskJournalStore.setState({ tasks: {}, _hasHydrated: true });
    useModelUsageLedgerStore.setState({
      subagentTotals: {
        requests: 0, apiRequests: 0, localCliRequests: 0,
        inputTokens: 0, outputTokens: 0, totalTokens: 0,
        cachedInputTokens: 0, reasoningTokens: 0,
      },
      recordedSubagentTaskIds: [],
      auxiliaryTotals: {
        requests: 0, apiRequests: 0, localCliRequests: 0,
        inputTokens: 0, outputTokens: 0, totalTokens: 0,
        cachedInputTokens: 0, reasoningTokens: 0,
      },
      recordedAuxiliaryUsageIds: [],
      _hasHydrated: true,
    });
    utilityGenerateTextMock.mockReset();
    generateBackendMock.mockReset();
    generateBackendMock.mockImplementation((_prompt: string | undefined, defaultResult: GenerateResult) => defaultResult);
    generateSmartTitle.mockReset();
    generateSmartTitle.mockResolvedValue("First request title");
    isSkillsAvailableMock.mockReturnValue(true);
    prepareForcedSkillsMock.mockReset();
    prepareForcedSkillsMock.mockResolvedValue([]);
    getSkillRegistryMock.mockReset();
    getSkillRegistryMock.mockResolvedValue({
      getAutoEnabled: () => [],
      prepareForcedSkills: prepareForcedSkillsMock,
    });
    createOpenAIGeneratorMock.mockReset();
    createOpenAIGeneratorMock.mockImplementation(
      (_config: unknown, _events: unknown, initialFiles?: ProjectFiles) =>
        createLifecycleTestBackend(initialFiles),
    );
    useSettingsStore.setState({
      ai: {
        ...useSettingsStore.getState().ai,
        runtime: "api",
        apiType: "openai",
        apiKey: "test-key",
        apiBaseUrl: "https://api.openai.com",
        model: "gpt-4.1",
        modelSelectionMode: "manual",
      },
      system: {
        ...useSettingsStore.getState().system,
        autoQaEnabled: false,
      },
    });
    useConversationStore.setState({
      conversations: {},
      activeId: null,
      _hasHydrated: true,
      legacyPlanModeMigrated: true,
    });
    useInteractiveStore.setState({ pending: [] });
    useSnapshotStore.setState({ snapshots: {}, _hasHydrated: true });
  });

  function renderGenerator() {
    const settingsState = useSettingsStore.getState();
    const settings = settingsState.ai;
    return renderHook(() => {
      const [isGenerating, setIsGenerating] = useState(false);
      const generator = useGenerator({
        settings,
        webSearchSettings: settingsState.webSearch,
        assetSearchSettings: settingsState.assetSearch,
        setMessages: useConversationStore.getState().setMessages,
        setFiles: useConversationStore.getState().setFiles,
        setIsGenerating,
        setTemplate: useConversationStore.getState().setTemplate,
        restartSandpack: vi.fn(),
      });
      return { ...generator, isGenerating };
    });
  }

  it("marks the task as needing attention when automatic QA fails", async () => {
    const state = useConversationStore.getState();
    const conversationId = state.createConversation();
    state.setFiles({ "src/App.tsx": "export default function App() { return null; }" });
    useSettingsStore.setState({
      system: { ...useSettingsStore.getState().system, autoQaEnabled: true },
    });
    generateBackendMock.mockImplementation((prompt: string | undefined, defaultResult: GenerateResult) => {
      if (prompt?.startsWith("Automatic QA round:")) {
        throw new Error("QA service unavailable");
      }
      return defaultResult;
    });

    const hook = renderGenerator();
    await act(async () => {
      await hook.result.current.generate("Build the project");
    });

    const task = useTaskJournalStore.getState().getTasksForConversation(conversationId)[0];
    expect(task.status).toBe("needs_attention");
    expect(task.phase).toBe("verifying");
    expect(task.events.map((event) => event.kind)).toContain("verification_started");
    expect(task.events.map((event) => event.kind)).toContain("verification_failed");
  });

  it("keeps the task requiring attention when automatic QA reaches its iteration limit", async () => {
    const state = useConversationStore.getState();
    const conversationId = state.createConversation();
    state.setFiles({ "src/App.tsx": "export default function App() { return null; }" });
    useSettingsStore.setState({
      system: { ...useSettingsStore.getState().system, autoQaEnabled: true },
    });
    generateBackendMock.mockImplementation((prompt: string | undefined, defaultResult: GenerateResult) => {
      if (prompt?.startsWith("Automatic QA round:")) {
        return { ...defaultResult, maxIterationsReached: true };
      }
      return defaultResult;
    });

    const hook = renderGenerator();
    await act(async () => {
      await hook.result.current.generate("Build the project");
    });

    const task = useTaskJournalStore.getState().getTasksForConversation(conversationId)[0];
    expect(task.status).toBe("needs_attention");
    expect(task.events.map((event) => event.kind)).toContain("verification_failed");
  });

  it("records automatic QA completion without claiming every check passed", async () => {
    const state = useConversationStore.getState();
    const conversationId = state.createConversation();
    state.setFiles({ "src/App.tsx": "export default function App() { return null; }" });
    useSettingsStore.setState({
      system: { ...useSettingsStore.getState().system, autoQaEnabled: true },
    });

    const hook = renderGenerator();
    await act(async () => {
      await hook.result.current.generate("Build the project");
    });

    const task = useTaskJournalStore.getState().getTasksForConversation(conversationId)[0];
    expect(task.status).toBe("completed");
    expect(task.events.map((event) => event.kind)).toContain("verification_completed");
    expect(task.events.map((event) => event.kind)).not.toContain("verification_passed");
  });

  it("starts a fresh task linked to the interrupted attempt instead of reusing its identity", async () => {
    const conversationId = useConversationStore.getState().createConversation();
    const previousTaskId = "previous-attempt";
    useTaskJournalStore.getState().startTask({
      id: previousTaskId,
      conversationId,
      kind: "conversation",
    });
    useTaskJournalStore.getState().finishTask(previousTaskId, "interrupted");

    const hook = renderGenerator();
    await act(async () => {
      await hook.result.current.generate(
        "Continue the interrupted project safely.",
        undefined,
        { continuedFromTaskId: previousTaskId },
      );
    });

    const tasks = useTaskJournalStore.getState().getTasksForConversation(conversationId);
    const continued = tasks.find((task) => task.continuedFromTaskId === previousTaskId);
    expect(continued).toBeDefined();
    expect(continued?.id).not.toBe(previousTaskId);
    expect(continued?.status).toBe("completed");
  });

  it("discards request preparation after a checkout within the same project", async () => {
    const state = useConversationStore.getState();
    const id = state.createConversation();
    state.setMessages([
      { role: "user", content: "Version B" },
      { role: "assistant", content: "Built B" },
    ]);
    state.setFiles({ "index.html": "B" });
    const assistant =
      useConversationStore.getState().conversations[id].messages[1];
    const checkpoint = useSnapshotStore
      .getState()
      .createSnapshot(id, `assistant-${assistant.id}`, { "index.html": "B" })!;
    state.setFiles({ "index.html": "C" });
    const preparation = deferred();
    const hook = renderGenerator();
    let generation!: Promise<void>;
    await act(async () => {
      generation = hook.result.current.generate(
        "Old pending request",
        undefined,
        { prepareRun: () => preparation.promise },
      );
      await Promise.resolve();
    });
    act(() =>
      useConversationStore.getState().checkoutSnapshot(id, checkpoint.id),
    );
    expect(hook.result.current.isGenerating).toBe(false);
    const checkedOut = useConversationStore.getState().conversations[id];
    await act(async () => {
      preparation.resolve();
      await generation;
    });
    const restored = useConversationStore.getState().conversations[id];
    expect(restored.files).toEqual({ "index.html": "B" });
    expect(restored.messages).toEqual(checkedOut.messages);
    expect(
      restored.messages.some(
        (message) => message.content === "Old pending request",
      ),
    ).toBe(false);
  });

  it("shows the user message and loading before request preparation resolves", async () => {
    const conversationId = useConversationStore.getState().createConversation();
    const preparation = deferred();
    const hook = renderGenerator();
    let generation!: Promise<void>;

    await act(async () => {
      generation = hook.result.current.generate("Build it", undefined, {
        forcedSkillIds: ["review-code"],
        designExpectedChangeModes: ["migrate"],
        prepareRun: () => preparation.promise,
      });
      await Promise.resolve();
    });

    expect(hook.result.current.isGenerating).toBe(true);
    expect(
      useConversationStore.getState().conversations[conversationId].messages,
    ).toEqual([
      expect.objectContaining({
        role: "user",
        content: "Build it",
        forcedSkillIds: ["review-code"],
        metadata: { designExpectedChangeModes: ["migrate"] },
      }),
    ]);

    await act(async () => {
      preparation.resolve();
      await generation;
    });

    expect(hook.result.current.isGenerating).toBe(false);
    expect(prepareForcedSkillsMock).toHaveBeenCalledWith(["review-code"]);
    expect(
      useConversationStore.getState().conversations[conversationId].messages,
    ).toHaveLength(1);
  });

  it("keeps the optimistic message but prevents preparation from continuing after stop", async () => {
    const conversationId = useConversationStore.getState().createConversation();
    const preparation = deferred();
    const prepareRun = vi.fn(() => preparation.promise);
    const hook = renderGenerator();
    let generation!: Promise<void>;

    await act(async () => {
      generation = hook.result.current.generate("Build it", undefined, {
        prepareRun,
      });
      await Promise.resolve();
    });
    expect(prepareRun).toHaveBeenCalledOnce();

    act(() => hook.result.current.stop());
    expect(hook.result.current.isGenerating).toBe(false);

    await act(async () => {
      preparation.resolve();
      await generation;
    });

    expect(
      useConversationStore.getState().conversations[conversationId].messages,
    ).toEqual([expect.objectContaining({ role: "user", content: "Build it" })]);
  });

  it("persists a Design change-mode policy resolved during preparation", async () => {
    const conversationId = useConversationStore.getState().createConversation();
    const hook = renderGenerator();
    const runOptions: NonNullable<
      Parameters<typeof hook.result.current.generate>[2]
    > = {
      prepareRun: async () => {
        runOptions.designExpectedChangeModes = ["migrate"];
      },
    };

    await act(async () => {
      await hook.result.current.generate(
        "Apply the selected system",
        undefined,
        runOptions,
      );
    });

    expect(
      useConversationStore.getState().conversations[conversationId].messages,
    ).toEqual([
      expect.objectContaining({
        role: "user",
        content: "Apply the selected system",
        metadata: expect.objectContaining({
          designExpectedChangeModes: ["migrate"],
          providerRouteHistory: [
            expect.objectContaining({
              operation: "generate",
              providerName: "OpenAI",
              model: "gpt-4.1",
              method: "manual",
              selectionReason: "manual",
            }),
          ],
        }),
      }),
    ]);
  });

  it("withdraws the final visible user message through a hidden assistant tail", async () => {
    const conversationId = useConversationStore.getState().createConversation();
    const preparation = deferred();
    const hook = renderGenerator();
    let generation!: Promise<void>;

    await act(async () => {
      generation = hook.result.current.generate(
        "Refine this card",
        [
          {
            id: "attachment-1",
            type: "image",
            name: "reference.png",
            mimeType: "image/png",
            size: 42,
          },
        ],
        {
          forcedSkillIds: ["art-direct-web"],
          designSelection: {
            protocolVersion: 2,
            elementId: "hero-card",
            label: "Hero card",
            tagName: "section",
            route: "/",
          },
          prepareRun: () => preparation.promise,
        },
      );
      await Promise.resolve();
    });

    act(() => {
      useConversationStore
        .getState()
        .setMessagesForConversation(conversationId, (messages) => [
          ...messages,
          { role: "assistant", content: null },
        ]);
    });

    let draft: ReturnType<typeof hook.result.current.withdrawLastUserMessage> =
      null;
    act(() => {
      draft = hook.result.current.withdrawLastUserMessage();
    });

    expect(draft).toEqual({
      content: "Refine this card",
      attachments: [
        {
          id: "attachment-1",
          type: "image",
          name: "reference.png",
          mimeType: "image/png",
          size: 42,
        },
      ],
      forcedSkillIds: ["art-direct-web"],
      designSelection: expect.objectContaining({ elementId: "hero-card" }),
    });
    expect(hook.result.current.isGenerating).toBe(false);
    expect(
      useConversationStore.getState().conversations[conversationId],
    ).toEqual(expect.objectContaining({ messages: [], title: DEFAULT_TITLE }));

    await act(async () => {
      preparation.resolve();
      await generation;
    });
    expect(
      useConversationStore.getState().conversations[conversationId].messages,
    ).toEqual([]);
  });

  it("starts one smart-title call from the first submitted request", async () => {
    const conversationId = useConversationStore.getState().createConversation();
    const preparation = deferred();
    const hook = renderGenerator();
    let firstGeneration!: Promise<void>;

    await act(async () => {
      firstGeneration = hook.result.current.generate(
        "Build the analytics dashboard",
        undefined,
        { prepareRun: () => preparation.promise },
      );
      await Promise.resolve();
    });

    await vi.waitFor(() => expect(generateSmartTitle).toHaveBeenCalledOnce());
    expect(generateSmartTitle).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          role: "user",
          content: "Build the analytics dashboard",
        }),
      ],
      expect.objectContaining({ model: expect.any(String) }),
      expect.any(Function),
    );
    await vi.waitFor(() =>
      expect(
        useConversationStore.getState().conversations[conversationId].title,
      ).toBe("First request title"),
    );

    await act(async () => {
      preparation.resolve();
      await firstGeneration;
      await hook.result.current.generate("Add a revenue chart");
    });

    expect(generateSmartTitle).toHaveBeenCalledOnce();
  });

  it("records provider token usage from the hidden smart-title request", async () => {
    const conversationId = useConversationStore.getState().createConversation();
    generateSmartTitle.mockImplementation(
      async (_messages, _config, generateTextOverride) => {
        await generateTextOverride("Title instructions", "user: Build a dashboard");
        return "Dashboard title";
      },
    );
    utilityGenerateTextMock.mockResolvedValue({
      text: "Dashboard title",
      response: { modelId: "gpt-4.1" },
      usage: {
        inputTokens: 17,
        outputTokens: 5,
        totalTokens: 22,
        inputTokenDetails: { cacheReadTokens: 3 },
        outputTokenDetails: { reasoningTokens: 1 },
      },
    });

    const hook = renderGenerator();
    await act(async () => {
      await hook.result.current.generate("Build a dashboard");
    });

    await vi.waitFor(() => {
      expect(useModelUsageLedgerStore.getState().auxiliaryTotals.totalTokens).toBe(22);
    });
    expect(utilityGenerateTextMock).toHaveBeenCalledOnce();
    expect(useModelUsageLedgerStore.getState().auxiliaryTotals).toMatchObject({
      requests: 1,
      apiRequests: 1,
      localCliRequests: 0,
      inputTokens: 17,
      outputTokens: 5,
      totalTokens: 22,
      cachedInputTokens: 3,
      reasoningTokens: 1,
    });
    expect(useModelUsageLedgerStore.getState().recordedAuxiliaryUsageIds).toHaveLength(1);
    expect(useConversationStore.getState().conversations[conversationId].messages)
      .not.toContainEqual(expect.objectContaining({ content: "Title instructions" }));
  });

  it("does not apply a late smart title after withdrawing the first request", async () => {
    const conversationId = useConversationStore.getState().createConversation();
    const preparation = deferred();
    let resolveTitle!: (title: string) => void;
    generateSmartTitle.mockReturnValueOnce(
      new Promise<string>((resolve) => {
        resolveTitle = resolve;
      }),
    );
    const hook = renderGenerator();
    let generation!: Promise<void>;

    await act(async () => {
      generation = hook.result.current.generate(
        "Temporary request",
        undefined,
        {
          prepareRun: () => preparation.promise,
        },
      );
      await Promise.resolve();
    });
    act(() => {
      hook.result.current.withdrawLastUserMessage();
    });
    await act(async () => {
      resolveTitle("Late title");
      await Promise.resolve();
    });

    expect(
      useConversationStore.getState().conversations[conversationId].title,
    ).toBe(DEFAULT_TITLE);
    await act(async () => {
      preparation.resolve();
      await generation;
    });
  });

  it("recovers a default title from the original request on a later turn", async () => {
    const conversationId = useConversationStore.getState().createConversation();
    useConversationStore
      .getState()
      .setMessages([{ role: "user", content: "Original dashboard request" }]);
    const hook = renderGenerator();

    await act(async () => {
      await hook.result.current.generate("Follow-up chart request");
    });

    await vi.waitFor(() => expect(generateSmartTitle).toHaveBeenCalledOnce());
    expect(generateSmartTitle).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          role: "user",
          content: "Original dashboard request",
        }),
      ],
      expect.objectContaining({ model: expect.any(String) }),
      expect.any(Function),
    );
    await vi.waitFor(() =>
      expect(
        useConversationStore.getState().conversations[conversationId].title,
      ).toBe("First request title"),
    );
  });
  it("accepts supplements during preparation and retains them cancelled after Stop", async () => {
    const conversationId = useConversationStore.getState().createConversation();
    const preparation = deferred();
    const hook = renderGenerator();
    let generation!: Promise<void>;
    await act(async () => {
      generation = hook.result.current.generate("Build", undefined, {
        prepareRun: () => preparation.promise,
      });
    });
    await act(async () => {
      expect(
        await hook.result.current.enqueueInstruction("Keep the header"),
      ).toBe(true);
    });
    expect(
      useConversationStore.getState().conversations[conversationId].messages,
    ).toHaveLength(1);
    expect(
      useConversationStore.getState().conversations[conversationId]
        .pendingUserInstructions?.[0].status,
    ).toBe("queued");
    act(() => hook.result.current.stop());
    expect(
      useConversationStore.getState().conversations[conversationId]
        .pendingUserInstructions?.[0].status,
    ).toBe("cancelled");
    await act(async () => {
      preparation.resolve();
      await generation;
    });
  });
});
