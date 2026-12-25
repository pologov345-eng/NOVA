import { mergeMessages } from "./merge-messages";
import { useConversationStore } from "../../store/conversation";
import { useSnapshotStore } from "../../store/snapshot";
import type { ProjectSnapshot } from "../../types";

/**
 * Snapshot the current files of the active conversation, keyed to its latest
 * assistant message so the user can roll back to this exact UI state.
 * Tool checkpoints are created after each project-changing tool callback,
 * not only when the whole run completes.
 */
export function createSnapshotForCurrentState(
  label?: string,
  conversationId?: string,
): ProjectSnapshot | undefined {
  const state = useConversationStore.getState();
  const conv = conversationId
    ? state.conversations[conversationId] ?? null
    : state.activeId
      ? state.conversations[state.activeId] ?? null
      : null;
  if (!conv) return undefined;
  const snapshotStore = useSnapshotStore.getState();
  const hasSnapshotHistory = snapshotStore.getSnapshots(conv.id).length > 0;
  if (Object.keys(conv.files).length === 0 && !hasSnapshotHistory) return undefined;
  const merged = mergeMessages(conv.messages);
  for (let i = merged.length - 1; i >= 0; i--) {
    if (merged[i].role === "assistant") {
      const snapshot = snapshotStore.createSnapshot(
        conv.id,
        merged[i].id,
        conv.files,
        conv.assets ?? {},
      );
      if (snapshot && label) {
        snapshotStore.renameSnapshot(conv.id, snapshot.id, label);
      }
      return snapshot;
    }
  }
  return undefined;
}
