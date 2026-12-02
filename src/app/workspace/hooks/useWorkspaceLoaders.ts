import { useCallback, useRef } from "react";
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
  /** Last server-saved conversation order, kept per repository so another repo's load cannot clobber it. */
  confirmedConvOrderRef: RefObject<Map<string, string[]>>;
  /** Last server-confirmed content per message id, for rolling back a failed edit. */
  confirmedContentRef: RefObject<Map<string, string>>;
  reposRequestIdRef: RefObject<number>;
  convsRequestIdRef: RefObject<number>;
  messagesRequestIdRef: RefObject<number>;
  nextReposRequestId: () => number;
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
  confirmedContentRef,
  reposRequestIdRef,
  convsRequestIdRef,
  messagesRequestIdRef,
  nextReposRequestId,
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
  // Monotonic id for plan refreshes. A slower refresh (or one that started before an account
  // switch, which begins a new refresh) must not overwrite the latest usage snapshot.
  const planRequestIdRef = useRef(0);

  const loadUserRepos = useCallback(async (requestId = nextReposRequestId()) => {
    // Reject before touching loading state, so a superseded refresh cannot strand the spinner.
    if (requestId !== reposRequestIdRef.current) return;
    setReposLoading(true);
    setReposError(null);
    try {
      const res = await fetch("/api/repos");
      // A newer refresh (another add/delete) took over; this response is stale.
      if (requestId !== reposRequestIdRef.current) return;
      if (res.ok) {
        const data = (await res.json()) as WorkspaceRepository[];
        // Parsing the body is async too: a newer request can take over while this body is still
        // downloading, so recheck before replacing the list.
        if (requestId !== reposRequestIdRef.current) return;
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
        if (requestId !== reposRequestIdRef.current) return;
        setReposError(data.error || "Failed to load repositories");
      }
    } catch (err) {
      if (requestId !== reposRequestIdRef.current) return;
      console.error("Failed to load user repositories:", err);
      setReposError("Network error while loading repositories");
    } finally {
      if (requestId === reposRequestIdRef.current) setReposLoading(false);
    }
  }, [
    pendingRepoSelectionRef,
    confirmedRepoOrderRef,
    reposRequestIdRef,
    nextReposRequestId,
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
          // Keyed by repository: a later load for another repo must not erase the order a failed
          // reorder needs to roll back to.
          confirmedConvOrderRef.current.set(
            repoId,
            threads.map((conv) => conv.id),
          );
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
    async (
      convId: string,
      requestId = nextMessagesRequestId(),
      background = false,
    ): Promise<ChatMessage[] | null> => {
      // An old stream's completion calls this with its own id after the user has moved on. Bail
      // before setting loading state, or the current thread shows a spinner forever.
      if (requestId !== messagesRequestIdRef.current) return null;
      // A background refresh (recovery polling) must not flip the visible history into its
      // initial loading state: `MessageList` swaps the whole thread for a spinner, which would
      // unmount every bubble and drop an open edit form.
      if (!background) {
        setMessagesLoading(true);
        setMessagesError(null);
      }
      try {
        const res = await fetch(`/api/conversations/${convId}/messages`);
        const data = await res.json();
        if (requestId !== messagesRequestIdRef.current) return null;
        if (res.ok) {
          setMessages(data);
          // Server-loaded content is the confirmed baseline a failed edit rolls back to.
          for (const msg of data as ChatMessage[]) {
            confirmedContentRef.current.set(msg.id, msg.content);
          }
          return data as ChatMessage[];
        } else {
          if (!background) setMessagesError(data.error || "Failed to load messages");
          return null;
        }
      } catch (err) {
        if (requestId !== messagesRequestIdRef.current) return null;
        console.error("Failed to load messages:", err);
        if (!background) setMessagesError("Network error while loading messages");
        return null;
      } finally {
        if (!background && requestId === messagesRequestIdRef.current) setMessagesLoading(false);
      }
    },
    [
      messagesRequestIdRef,
      nextMessagesRequestId,
      confirmedContentRef,
      setMessages,
      setMessagesLoading,
      setMessagesError,
    ],
  );

  const loadPlanUsage = useCallback(async () => {
    const requestId = ++planRequestIdRef.current;
    try {
      const res = await fetch("/api/user/plan");
      if (!res.ok) return;
      const data = await res.json();
      if (requestId === planRequestIdRef.current) setPlanUsage(data);
    } catch (err) {
      console.error("Failed to load user plan usage:", err);
    }
  }, [setPlanUsage]);

  return { loadUserRepos, loadConversations, loadMessages, loadPlanUsage };
}
