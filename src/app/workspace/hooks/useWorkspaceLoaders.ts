import { useCallback } from "react";
import type { Dispatch, RefObject, SetStateAction } from "react";
import type {
  ChatMessage,
  ConversationThread,
  PlanUsageData,
  WorkspaceRepository,
} from "../../components/workspace/types";

interface WorkspaceLoadersOptions {
  pendingRepoSelectionRef: RefObject<string | null>;
  confirmedRepoOrderRef: RefObject<string[]>;
  confirmedConvOrderRef: RefObject<{ repositoryId: string; ids: string[] }>;
  convsRequestIdRef: RefObject<number>;
  messagesRequestIdRef: RefObject<number>;
  nextConvsRequestId: () => number;
  nextMessagesRequestId: () => number;
  setRepositories: Dispatch<SetStateAction<WorkspaceRepository[]>>;
  setReposLoading: Dispatch<SetStateAction<boolean>>;
  setReposError: Dispatch<SetStateAction<string | null>>;
  setSelectedRepo: Dispatch<SetStateAction<WorkspaceRepository | null>>;
  setConversations: Dispatch<SetStateAction<ConversationThread[]>>;
  setConvsLoading: Dispatch<SetStateAction<boolean>>;
  setConvsError: Dispatch<SetStateAction<string | null>>;
  setSelectedConversation: Dispatch<SetStateAction<ConversationThread | null>>;
  setMessages: Dispatch<SetStateAction<ChatMessage[]>>;
  setMessagesLoading: Dispatch<SetStateAction<boolean>>;
  setMessagesError: Dispatch<SetStateAction<string | null>>;
  setPlanUsage: Dispatch<SetStateAction<PlanUsageData | null>>;
}

/** The four independently-cancelled list loads the workspace page coordinates. */
export function useWorkspaceLoaders({
  pendingRepoSelectionRef,
  confirmedRepoOrderRef,
  confirmedConvOrderRef,
  convsRequestIdRef,
  messagesRequestIdRef,
  nextConvsRequestId,
  nextMessagesRequestId,
  setRepositories,
  setReposLoading,
  setReposError,
  setSelectedRepo,
  setConversations,
  setConvsLoading,
  setConvsError,
  setSelectedConversation,
  setMessages,
  setMessagesLoading,
  setMessagesError,
  setPlanUsage,
}: WorkspaceLoadersOptions) {
  const loadUserRepos = useCallback(async () => {
    setReposLoading(true);
    setReposError(null);
    try {
      const res = await fetch("/api/repos");
      if (res.ok) {
        const data = (await res.json()) as WorkspaceRepository[];
        setRepositories(data);
        confirmedRepoOrderRef.current = data.map((repo) => repo.id);
        const requested = pendingRepoSelectionRef.current;
        if (requested) {
          pendingRepoSelectionRef.current = null;
          const match = data.find((repo) => repo.id === requested);
          if (match) setSelectedRepo(match);
        }
      } else {
        const data = await res.json();
        setReposError(data.error || "Failed to load repositories");
      }
    } catch (err) {
      console.error("Failed to load user repositories:", err);
      setReposError("Network error while loading repositories");
    } finally {
      setReposLoading(false);
    }
  }, [
    pendingRepoSelectionRef,
    confirmedRepoOrderRef,
    setRepositories,
    setReposLoading,
    setReposError,
    setSelectedRepo,
  ]);

  const loadConversations = useCallback(
    async (repoId: string, requestId = nextConvsRequestId()) => {
      // Reject a superseded call before touching loading state, otherwise it would raise the
      // spinner and never clear it.
      if (requestId !== convsRequestIdRef.current) return;
      setConvsLoading(true);
      setConvsError(null);
      try {
        const res = await fetch(`/api/conversations?repositoryId=${repoId}`);
        const data = res.ok ? await res.json() : await res.json();
        // A newer selection has taken over; this response describes a repository no longer shown.
        if (requestId !== convsRequestIdRef.current) return;
        if (res.ok) {
          const threads = data as ConversationThread[];
          setConversations(threads);
          // The selected thread is a snapshot taken when it was created or clicked. A brand-new
          // thread is renamed from its first question after the answer, so without refreshing the
          // snapshot the header keeps showing the placeholder name while the sidebar shows the title.
          setSelectedConversation((prev) => {
            if (!prev) return prev;
            const fresh = threads.find((conv) => conv.id === prev.id);
            return fresh && fresh.title !== prev.title ? fresh : prev;
          });
          confirmedConvOrderRef.current = {
            repositoryId: repoId,
            ids: threads.map((conv) => conv.id),
          };
        } else {
          setConvsError(data.error || "Failed to load conversations");
        }
      } catch (err) {
        if (requestId !== convsRequestIdRef.current) return;
        console.error("Failed to load conversations:", err);
        setConvsError("Network error while loading conversations");
      } finally {
        if (requestId === convsRequestIdRef.current) setConvsLoading(false);
      }
    },
    [
      convsRequestIdRef,
      nextConvsRequestId,
      confirmedConvOrderRef,
      setConversations,
      setConvsLoading,
      setConvsError,
      setSelectedConversation,
    ],
  );

  const loadMessages = useCallback(
    async (convId: string, requestId = nextMessagesRequestId()) => {
      // An old stream's completion calls this with its own id after the user has moved on. Bail
      // before setting loading state, or the current thread shows a spinner forever.
      if (requestId !== messagesRequestIdRef.current) return;
      setMessagesLoading(true);
      setMessagesError(null);
      try {
        const res = await fetch(`/api/conversations/${convId}/messages`);
        const data = await res.json();
        if (requestId !== messagesRequestIdRef.current) return;
        if (res.ok) {
          setMessages(data);
        } else {
          setMessagesError(data.error || "Failed to load messages");
        }
      } catch (err) {
        if (requestId !== messagesRequestIdRef.current) return;
        console.error("Failed to load messages:", err);
        setMessagesError("Network error while loading messages");
      } finally {
        if (requestId === messagesRequestIdRef.current) setMessagesLoading(false);
      }
    },
    [
      messagesRequestIdRef,
      nextMessagesRequestId,
      setMessages,
      setMessagesLoading,
      setMessagesError,
    ],
  );

  const loadPlanUsage = useCallback(async () => {
    try {
      const res = await fetch("/api/user/plan");
      if (res.ok) {
        const data = await res.json();
        setPlanUsage(data);
      }
    } catch (err) {
      console.error("Failed to load user plan usage:", err);
    }
  }, [setPlanUsage]);

  return { loadUserRepos, loadConversations, loadMessages, loadPlanUsage };
}
