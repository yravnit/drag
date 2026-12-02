import { useCallback, useEffect, useRef } from "react";
import type { Dispatch, RefObject, SetStateAction } from "react";
import type {
  ConversationThread,
  WorkspaceRepository,
} from "../../components/workspace/types";

interface ConversationActionsOptions {
  selectedRepo: WorkspaceRepository | null;
  conversations: ConversationThread[];
  setConversations: Dispatch<SetStateAction<ConversationThread[]>>;
  setSelectedConversation: Dispatch<SetStateAction<ConversationThread | null>>;
  /** Count of in-flight creates; a nonzero count keeps the composer and "New" locked. */
  setCreatingConversation: Dispatch<SetStateAction<number>>;
  /** Live account id, so a create started under another account cannot release the new one's lock. */
  sessionUserIdRef: RefObject<string | undefined>;
  loadConversations: (repoId: string, requestId?: number) => Promise<void>;
}

/** Create, rename, and delete a chat thread. */
export function useConversationActions({
  selectedRepo,
  conversations,
  setConversations,
  setSelectedConversation,
  setCreatingConversation,
  sessionUserIdRef,
  loadConversations,
}: ConversationActionsOptions) {
  // Lives for the hook's lifetime and tracks the *current* repository view. The async create
  // completion reads it to tell whether the user is still on the repository it was started for.
  const selectedRepoIdRef = useRef<string | null>(selectedRepo?.id ?? null);
  const selectedRepoId = selectedRepo?.id ?? null;
  useEffect(() => {
    selectedRepoIdRef.current = selectedRepoId;
  }, [selectedRepoId]);

  const handleCreateConversation = useCallback(async () => {
    if (!selectedRepo) return;
    const repoId = selectedRepo.id;
    const accountId = sessionUserIdRef.current;
    // The POST takes a beat. Without this flag the composer stays bound to the thread the user is
    // trying to leave, so typing straight after "New" sends the question to the previous thread and
    // it vanishes when the new (empty) thread takes over. Counted, not a boolean, so one create
    // finishing cannot unlock the controls while another is still pending.
    setCreatingConversation((count) => count + 1);
    try {
      const res = await fetch("/api/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          repositoryId: repoId,
          title: `Conversation ${conversations.length + 1}`,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Could not start a new chat.");
      }
      const data = await res.json();
      // Only refresh and select the new thread if this operation still owns the repository view.
      // If the user switched while the POST was in flight, loading repo A here would replace the
      // current repository's threads and select a thread from the wrong repo.
      if (selectedRepoIdRef.current === repoId) {
        await loadConversations(repoId);
        // The refresh can outlive a repository switch too: selecting a thread from the repo we
        // already left would point the current view at the wrong conversation.
        if (selectedRepoIdRef.current !== repoId) return;
        setSelectedConversation({
          id: data.conversationId,
          title: data.title,
          repositoryId: repoId,
        });
      }
    } finally {
      // The account-change reset can zero the shared count while this create is still running.
      // Only the account that started it may release the lock, or an old create would unlock the
      // new account's composer mid-create.
      if (sessionUserIdRef.current === accountId) {
        setCreatingConversation((count) => Math.max(count - 1, 0));
      }
    }
  }, [selectedRepo, conversations.length, setCreatingConversation, sessionUserIdRef, loadConversations, setSelectedConversation]);

  const handleRenameConversation = async (convId: string, newTitle: string) => {
    try {
      const res = await fetch(`/api/conversations/${convId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: newTitle }),
      });
      if (res.ok) {
        setConversations((prev) =>
          prev.map((c) => (c.id === convId ? { ...c, title: newTitle } : c)),
        );
        // Compare inside the updater: `selectedConversation` here is a render-time closure that may
        // be stale, and it must not rename whichever thread is selected now.
        setSelectedConversation((prev) =>
          prev && prev.id === convId ? { ...prev, title: newTitle } : prev,
        );
      }
    } catch (err) {
      console.error("Failed to rename conversation:", err);
    }
  };

  const handleDeleteConversation = async (convId: string) => {
    const res = await fetch(`/api/conversations/${convId}`, {
      method: "DELETE",
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || "Could not delete this chat.");
    }
    setConversations((prev) => prev.filter((c) => c.id !== convId));
    // Only clear the selection if the deleted thread is still the one selected: deleting A must
    // not clear a newly selected B. The page's selection effect clears the messages when this
    // actually nulls the selection.
    setSelectedConversation((prev) => (prev && prev.id === convId ? null : prev));
  };

  return { handleCreateConversation, handleRenameConversation, handleDeleteConversation };
}
