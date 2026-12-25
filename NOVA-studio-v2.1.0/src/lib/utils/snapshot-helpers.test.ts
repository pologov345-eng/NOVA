import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  conversationState: undefined as unknown,
  snapshotState: undefined as unknown,
}));

vi.mock("../../store/conversation", () => ({
  useConversationStore: {
    getState: () => mocks.conversationState,
  },
}));

vi.mock("../../store/snapshot", () => ({
  useSnapshotStore: {
    getState: () => mocks.snapshotState,
  },
}));

import { createSnapshotForCurrentState } from "./snapshot-helpers";

describe("createSnapshotForCurrentState", () => {
  afterEach(() => {
    vi.clearAllMocks();
    mocks.conversationState = undefined;
    mocks.snapshotState = undefined;
  });

  it("creates and labels a checkpoint after a tool changes project files", () => {
    const files = { "src/App.tsx": "export default 1;" };
    const createSnapshot = vi.fn().mockReturnValue({ id: "snapshot-2" });
    const renameSnapshot = vi.fn();
    const getSnapshots = vi.fn().mockReturnValue([{ id: "snapshot-1" }]);
    mocks.conversationState = {
      activeId: "conversation-1",
      conversations: {
        "conversation-1": {
          id: "conversation-1",
          files,
          assets: {},
          messages: [
            { id: "assistant-1", role: "assistant", content: "Updated file." },
          ],
        },
      },
    };
    mocks.snapshotState = { createSnapshot, renameSnapshot, getSnapshots };

    const result = createSnapshotForCurrentState("Tool action checkpoint");

    expect(result).toEqual({ id: "snapshot-2" });
    expect(createSnapshot).toHaveBeenCalledWith(
      "conversation-1",
      "assistant-assistant-1",
      files,
      {},
    );
    expect(renameSnapshot).toHaveBeenCalledWith(
      "conversation-1",
      "snapshot-2",
      "Tool action checkpoint",
    );
  });

  it("records the empty state when the last project file was deleted", () => {
    const createSnapshot = vi.fn().mockReturnValue({ id: "snapshot-empty" });
    const renameSnapshot = vi.fn();
    const getSnapshots = vi.fn().mockReturnValue([{ id: "snapshot-before-delete" }]);
    mocks.conversationState = {
      activeId: "conversation-1",
      conversations: {
        "conversation-1": {
          id: "conversation-1",
          files: {},
          assets: {},
          messages: [
            { id: "assistant-1", role: "assistant", content: "Removed files." },
          ],
        },
      },
    };
    mocks.snapshotState = { createSnapshot, renameSnapshot, getSnapshots };

    createSnapshotForCurrentState("Tool action checkpoint");

    expect(createSnapshot).toHaveBeenCalledWith(
      "conversation-1",
      "assistant-assistant-1",
      {},
      {},
    );
    expect(renameSnapshot).toHaveBeenCalledWith(
      "conversation-1",
      "snapshot-empty",
      "Tool action checkpoint",
    );
  });

  it("snapshots the requested project even when another project is active", () => {
    const files = { "src/Worker.ts": "export const worker = true;" };
    const snapshot = { id: "snapshot-target" };
    const createSnapshot = vi.fn().mockReturnValue(snapshot);
    const renameSnapshot = vi.fn();
    const getSnapshots = vi.fn().mockReturnValue([{ id: "previous" }]);
    mocks.conversationState = {
      activeId: "conversation-active",
      conversations: {
        "conversation-active": {
          id: "conversation-active",
          files: { "src/Active.ts": "active" },
          assets: {},
          messages: [{ id: "active-message", role: "assistant", content: "Active" }],
        },
        "conversation-target": {
          id: "conversation-target",
          files,
          assets: {},
          messages: [{ id: "target-message", role: "assistant", content: "Target" }],
        },
      },
    };
    mocks.snapshotState = { createSnapshot, renameSnapshot, getSnapshots };

    const result = createSnapshotForCurrentState("Recovery checkpoint", "conversation-target");

    expect(result).toBe(snapshot);
    expect(createSnapshot).toHaveBeenCalledWith(
      "conversation-target",
      "assistant-target-message",
      files,
      {},
    );
  });

  it("does not create an initial empty snapshot without project history", () => {
    const createSnapshot = vi.fn();
    const renameSnapshot = vi.fn();
    const getSnapshots = vi.fn().mockReturnValue([]);
    mocks.conversationState = {
      activeId: "conversation-1",
      conversations: {
        "conversation-1": {
          id: "conversation-1",
          files: {},
          assets: {},
          messages: [
            { id: "assistant-1", role: "assistant", content: "Hello." },
          ],
        },
      },
    };
    mocks.snapshotState = { createSnapshot, renameSnapshot, getSnapshots };

    createSnapshotForCurrentState("Tool action checkpoint");

    expect(createSnapshot).not.toHaveBeenCalled();
  });
});
