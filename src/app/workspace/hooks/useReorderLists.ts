import { useCallback, useEffect, useRef } from "react";
import type { Dispatch, RefObject, SetStateAction } from "react";
import type {
  ConversationThread,
  WorkspaceRepository,
} from "../../components/workspace/types";

/**
 * Reorders a list to match `orderedIds`. Rows the id list does not mention keep their relative
 * order at the end, so an optimistic apply never drops a row that a concurrent poll or refetch
 * just added to the list.
 */
export function orderByIds<T extends { id: string }>(list: T[], orderedIds: string[]): T[] {
  const rank = new Map(orderedIds.map((id, index) => [id, index]));
  return [
    ...list
      .filter((item) => rank.has(item.id))
      .sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0)),
    ...list.filter((item) => !rank.has(item.id)),
  ];
}

interface ReorderListsOptions {
  conversations: ConversationThread[];
  setRepositories: Dispatch<SetStateAction<WorkspaceRepository[]>>;
  setConversations: Dispatch<SetStateAction<ConversationThread[]>>;
  setReposError: Dispatch<SetStateAction<string | null>>;
  setConvsError: Dispatch<SetStateAction<string | null>>;
  /** Order the server last acknowledged for repositories; the only thing a failed write restores. */
  confirmedRepoOrderRef: RefObject<string[]>;
  /** Same, for the conversations of each repository, keyed by repository id. */
  confirmedConvOrderRef: RefObject<Map<string, string[]>>;
  /** Repository currently on screen, so a failed reorder for another repo cannot surface here. */
  selectedRepoId: string | null;
}

/**
 * Drag-and-drop ordering for repositories and conversations. Each list gets its own promise chain
 * so a repository drop and a conversation drop never wait on each other, plus a monotonic write
 * counter: a write only rolls the list back if it is still the newest one.
 */
export function useReorderLists({
  conversations,
  setRepositories,
  setConversations,
  setReposError,
  setConvsError,
  confirmedRepoOrderRef,
  confirmedConvOrderRef,
  selectedRepoId,
}: ReorderListsOptions) {
  const repoOrderSeqRef = useRef(0);
  // Lazy: the chains are only needed once a user actually drags something.
  const repoOrderChainRef = useRef<Promise<void> | null>(null);
  const convOrderSeqRef = useRef(0);
  const convOrderChainRef = useRef<Promise<void> | null>(null);
  // Tracks the *current* view; the reorder completion compares against it, not the repo captured
  // when the drag started.
  const selectedRepoIdRef = useRef<string | null>(selectedRepoId);
  useEffect(() => {
    selectedRepoIdRef.current = selectedRepoId;
  }, [selectedRepoId]);

  const handleReorderRepositories = useCallback(
    (orderedIds: string[]) => {
      const writeId = ++repoOrderSeqRef.current;
      setRepositories((prev) => orderByIds(prev, orderedIds));
      repoOrderChainRef.current = (repoOrderChainRef.current ?? Promise.resolve())
        .catch(() => {})
        .then(async () => {
          const res = await fetch("/api/repos/reorder", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ orderedIds }),
          });
          if (!res.ok) throw new Error("Could not save the repository order.");
          confirmedRepoOrderRef.current = orderedIds;
        })
        .catch((err: unknown) => {
          if (writeId !== repoOrderSeqRef.current) return;
          setRepositories((prev) => orderByIds(prev, confirmedRepoOrderRef.current));
          setReposError(
            err instanceof Error ? err.message : "Could not save the repository order.",
          );
        });
    },
    [setRepositories, setReposError, confirmedRepoOrderRef],
  );

  const handleReorderConversations = useCallback(
    (repositoryId: string, orderedIds: string[]) => {
      // `ConversationList` commits only the rows its own filter shows, unlike `Sidebar`, which
      // re-appends the repositories it hid. The route writes a dense 0..n-1 order for exactly the
      // ids it is given, so the hidden threads have to be carried here or they keep a stale
      // position and interleave with the ones just ordered.
      const orderedSet = new Set(orderedIds);
      const complete = [
        ...orderedIds,
        ...conversations.filter((conv) => !orderedSet.has(conv.id)).map((conv) => conv.id),
      ];
      const writeId = ++convOrderSeqRef.current;
      setConversations((prev) => orderByIds(prev, complete));
      convOrderChainRef.current = (convOrderChainRef.current ?? Promise.resolve())
        .catch(() => {})
        .then(async () => {
          const res = await fetch("/api/conversations/reorder", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ repositoryId, orderedIds: complete }),
          });
          if (!res.ok) throw new Error("Could not save the chat order.");
          confirmedConvOrderRef.current.set(repositoryId, complete);
        })
        .catch((err: unknown) => {
          if (writeId !== convOrderSeqRef.current) return;
          // The user may have switched repositories while the save was in flight. The map holds
          // A's order, but rolling back and reporting an error belong to A's view only.
          if (selectedRepoIdRef.current !== repositoryId) return;
          const confirmed = confirmedConvOrderRef.current.get(repositoryId);
          if (confirmed) setConversations((prev) => orderByIds(prev, confirmed));
          setConvsError(err instanceof Error ? err.message : "Could not save the chat order.");
        });
    },
    [conversations, setConversations, setConvsError, confirmedConvOrderRef, selectedRepoIdRef],
  );

  return { handleReorderRepositories, handleReorderConversations };
}
