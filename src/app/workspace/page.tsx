"use client";

import { useCallback, useEffect, useRef } from "react";
import Link from "next/link";
import { useSession } from "@/lib/auth/client";
import { Globe, Loader2, Lock } from "lucide-react";
import { Toggle, ToggleGroup } from "@ui-sdk/react/toggle";
import { Button } from "@/components/ui/Button";
import { GithubIcon } from "@/components/ui/GithubIcon";
import { type GitHubAccessMode } from "@/lib/auth/accessMode";
import { cn } from "@/lib/cn";
import { WorkspaceShell } from "../components/workspace/WorkspaceShell";
import { RepoDeleteDialog } from "../components/workspace/RepoDeleteDialog";
import type { Citation } from "../components/workspace/types";
import { MAX_CHAT_MESSAGE_LENGTH } from "../components/workspace/types";
import { useAccessMode } from "./hooks/useAccessMode";
import { useChatStreams } from "./hooks/useChatStreams";
import { useConversationActions } from "./hooks/useConversationActions";
import { useGithubRepos } from "./hooks/useGithubRepos";
import { resolveSelectedModel, useNvidiaModels } from "./hooks/useNvidiaModels";
import { useReorderLists } from "./hooks/useReorderLists";
import { useRepoActions } from "./hooks/useRepoActions";
import { useRepoStatusPolling } from "./hooks/useRepoStatusPolling";
import { useRequestIds } from "./hooks/useRequestIds";
import { useWorkspaceLoaders } from "./hooks/useWorkspaceLoaders";
import { useWorkspaceState } from "./hooks/useWorkspaceState";

/** Signed-out entry screen: access-mode choice plus the GitHub sign-in handoff. */
function SignInScreen({
  selectedAccessMode,
  onSelectAccessMode,
  onSignIn,
}: {
  selectedAccessMode: GitHubAccessMode;
  onSelectAccessMode: (mode: GitHubAccessMode) => void;
  onSignIn: () => void;
}) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-page bg-hero px-6 py-12 text-ink">
      <div className="w-full max-w-md">
        <div className="flex flex-col items-center text-center">
          <Link
            href="/"
            aria-label="DRAG home"
            className="inline-flex items-center transition-opacity duration-150 hover:opacity-75"
          >
            <span className="font-brand text-3xl sm:text-4xl leading-none tracking-wide text-ink">
              DRAG
            </span>
          </Link>

          <h1 className="mt-6 font-display text-[28px] font-semibold tracking-display text-ink">
            Sign in to your workspace
          </h1>
        </div>

        <ToggleGroup
          value={[selectedAccessMode]}
          onValueChange={(value) => {
            const next = value[0];
            if (next === "public" || next === "full") onSelectAccessMode(next);
          }}
          multiple={false}
          deselectable={false}
          orientation="vertical"
          aria-label="GitHub access mode"
          className="mt-6 flex w-full flex-col space-y-2"
        >
          <Toggle
            value="public"
            className={cn(
              "flex h-auto min-h-0 w-full cursor-pointer flex-col items-center justify-center gap-1 rounded-card border p-3 text-center transition-colors duration-150 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60",
              selectedAccessMode === "public"
                ? "border-accent bg-accent-soft"
                : "border-line bg-surface hover:border-line-2 hover:bg-surface-2",
            )}
          >
            <span className="inline-flex items-center justify-center gap-2 text-sm font-semibold text-ink">
              <Globe
                className={cn(
                  "size-4 shrink-0",
                  selectedAccessMode === "public" ? "text-accent-ink" : "text-ink-4",
                )}
                aria-hidden
              />
              Public-only
            </span>
            <span className="block text-xs font-medium text-ink-3">
              Index public repositories. Private ones are rejected.
            </span>
          </Toggle>

          <Toggle
            value="full"
            className={cn(
              "flex h-auto min-h-0 w-full cursor-pointer flex-col items-center justify-center gap-1 rounded-card border p-3 text-center transition-colors duration-150 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60",
              selectedAccessMode === "full"
                ? "border-accent bg-accent-soft"
                : "border-line bg-surface hover:border-line-2 hover:bg-surface-2",
            )}
          >
            <span className="inline-flex items-center justify-center gap-2 text-sm font-semibold text-ink">
              <Lock
                className={cn(
                  "size-4 shrink-0",
                  selectedAccessMode === "full" ? "text-accent-ink" : "text-ink-4",
                )}
                aria-hidden
              />
              Full repository access
            </span>
            <span className="block text-xs font-medium text-ink-3">
              Public, private, and organization repositories.
            </span>
          </Toggle>
        </ToggleGroup>

        <Button size="lg" onClick={onSignIn} className="mt-6 w-full">
          <GithubIcon className="size-4" />
          Sign in with GitHub ({selectedAccessMode === "public" ? "Public-only" : "Full Access"})
        </Button>

        <p className="mt-8 text-center text-xs text-ink-4">
          <Link
            href="/"
            className="font-semibold text-ink-3 transition-colors duration-150 hover:text-ink"
          >
            Back to the DRAG overview
          </Link>
        </p>
      </div>
    </div>
  );
}

export default function Home() {
  const { data: session, isPending } = useSession();
  const {
    selectedAccessMode,
    setSelectedAccessMode,
    userAccessMode,
    handleSignIn,
    handleUpgradeAccess,
    handleSignOut,
  } = useAccessMode(session);

  const {
    repositoriesList, setRepositoriesList, reposLoading, setReposLoading, reposError, setReposError,
    selectedRepo, setSelectedRepo, pendingRepoDelete, setPendingRepoDelete, conversationsList,
    setConversationsList, convsLoading, setConvsLoading, convsError, setConvsError,
    selectedConversation, setSelectedConversation, pendingConversationCreates,
    setPendingConversationCreates,
    messagesList, setMessagesList, messagesLoading, setMessagesLoading, messagesError,
    setMessagesError, isAddingRepo, setIsAddingRepo, repoAddLoading, setRepoAddLoading, repoAddError,
    setRepoAddError, statusTracker, setStatusTracker, messageText, setMessageText, isStreaming,
    setIsStreaming, chatError, setChatError, citationDetail, setCitationDetail, planUsage,
    setPlanUsage, isPlanModalOpen, setIsPlanModalOpen, selectedModel, setSelectedModel,
    isModelManuallyPicked, setIsModelManuallyPicked, responseMode, setResponseMode,
  } = useWorkspaceState();

  // Account scope for in-flight flows. A user change on this still-mounted page resets the
  // workspace state below; flows that started under the previous account compare against this ref.
  const sessionUserId = session?.user?.id;
  const sessionUserIdRef = useRef<string | undefined>(sessionUserId);

  const { githubRepos, githubLoading, githubHasMore, loadGithubRepos, loadMoreGithub } =
    useGithubRepos();

  // The verified catalog is fetched here; the effective model is derived, so the
  // catalog settling does not cost an extra render or push state back up.
  const nvidiaModels = useNvidiaModels();
  const activeModel = resolveSelectedModel(selectedModel, isModelManuallyPicked, nvidiaModels);

  const {
    reposRequestIdRef,
    convsRequestIdRef,
    messagesRequestIdRef,
    nextReposRequestId,
    nextConvsRequestId,
    nextMessagesRequestId,
  } = useRequestIds(setMessagesLoading);

  // Order the server last acknowledged for each list; the only thing a failed reorder may restore.
  const confirmedRepoOrderRef = useRef<string[]>([]);
  // Per-repository conversation order, so a load for another repository cannot erase the order a
  // failed reorder needs to roll back to.
  const confirmedConvOrderRef = useRef<Map<string, string[]>>(new Map());
  // Last server-confirmed content per message id, for rolling back a failed edit over an
  // optimistic value.
  const confirmedContentRef = useRef<Map<string, string>>(new Map());

  const { handleReorderRepositories, handleReorderConversations } = useReorderLists({
    conversations: conversationsList,
    setRepositories: setRepositoriesList,
    setConversations: setConversationsList,
    setReposError,
    setConvsError,
    confirmedRepoOrderRef,
    confirmedConvOrderRef,
    selectedRepoId: selectedRepo?.id ?? null,
  });

  // Monotonic edit request sequence per message.
  // When an edit fails, only roll back if this request is still the newest edit for this message.
  // Otherwise, a slow failure from an earlier edit would roll back a newer edit that already succeeded.
  const messageEditSeqRef = useRef<Map<string, number>>(new Map());

  // Repository id requested via query params `?repo=<id>`.
  const pendingRepoSelectionRef = useRef<string | null>(null);

  const { loadUserRepos, loadConversations, loadMessages, loadPlanUsage } = useWorkspaceLoaders({
    pendingRepoSelectionRef, confirmedRepoOrderRef, confirmedConvOrderRef, confirmedContentRef,
    reposRequestIdRef, convsRequestIdRef, messagesRequestIdRef, nextReposRequestId,
    nextConvsRequestId, nextMessagesRequestId,
    setRepositories: setRepositoriesList, setReposLoading, setReposError, setSelectedRepo,
    setConversations: setConversationsList, setConvsLoading, setConvsError, setSelectedConversation,
    setMessages: setMessagesList, setMessagesLoading, setMessagesError, setPlanUsage,
  });

  const { handleSendMessage, handleRetryMessage, handleRegenerateMessage, handleEditMessage } =
    useChatStreams({
      selectedConversation, selectedRepo, messagesList, messageText, isStreaming,
      selectedModel: activeModel, responseMode, sessionUserIdRef, messagesRequestIdRef,
      nextMessagesRequestId,
      setMessageText, setMessagesList, setIsStreaming, setChatError, loadMessages, loadConversations,
      loadPlanUsage, messageEditSeqRef, confirmedContentRef,
    });

  const { handleAddRepo, handleRetryRepo, handleDeleteRepo } = useRepoActions({
    planUsage, selectedRepo, statusTracker, pendingRepoSelectionRef, sessionUserIdRef,
    setRepositories: setRepositoriesList, setSelectedRepo, setStatusTracker, setIsAddingRepo,
    setRepoAddLoading, setRepoAddError, setPendingRepoDelete, loadUserRepos, loadPlanUsage,
  });

  const { handleCreateConversation, handleRenameConversation, handleDeleteConversation } =
    useConversationActions({
      selectedRepo, conversations: conversationsList,
      setConversations: setConversationsList, setSelectedConversation,
      setCreatingConversation: setPendingConversationCreates, sessionUserIdRef, loadConversations,
    });

  useRepoStatusPolling({ statusTracker, setStatusTracker, setRepositories: setRepositoriesList });

  // Keyed on the user id, not the `session` object: Better Auth hands back a fresh object identity
  // for the same signed-in user when the window regains focus, which flipped the sidebar to its
  // loading state on every alt-tab.
  const selectedConversationId = selectedConversation?.id ?? null;

  const previousSessionUserRef = useRef<string | undefined>(undefined);

  // Load user repositories and plan usage on session ready. `?repo=<id>&q=<prompt>` deep-links open
  // that repository selected and prefill the composer; read once, off `window`, because the page is
  // also rendered without a query string.
  useEffect(() => {
    sessionUserIdRef.current = sessionUserId;
    if (!sessionUserId) return;
    // A different user signed in on this still-mounted page: wipe the previous user's workspace
    // state and supersede their in-flight loads before fetching the new user's data, so a late
    // response cannot restore the old user's repositories or threads. Reset every account-owned
    // value, not just the lists: drafts, citations, plan usage and pending prompts would otherwise
    // render under the new account.
    if (
      previousSessionUserRef.current !== undefined &&
      previousSessionUserRef.current !== sessionUserId
    ) {
      nextReposRequestId();
      nextConvsRequestId();
      nextMessagesRequestId();
      setRepositoriesList([]);
      setReposLoading(false);
      setReposError(null);
      setSelectedRepo(null);
      setPendingRepoDelete(null);
      setConversationsList([]);
      setConvsLoading(false);
      setConvsError(null);
      setSelectedConversation(null);
      setPendingConversationCreates(0);
      setMessagesList([]);
      setMessagesLoading(false);
      setMessagesError(null);
      setStatusTracker(null);
      setMessageText("");
      setIsStreaming(false);
      setChatError("");
      setCitationDetail(null);
      setPlanUsage(null);
      setIsPlanModalOpen(false);
      setIsAddingRepo(false);
      setRepoAddLoading(false);
      setRepoAddError("");
      setSelectedModel("default");
      setIsModelManuallyPicked(false);
    }
    previousSessionUserRef.current = sessionUserId;
    const params = new URLSearchParams(window.location.search);
    pendingRepoSelectionRef.current = params.get("repo");
    const prompt = params.get("q");
    if (prompt) setMessageText(prompt.slice(0, MAX_CHAT_MESSAGE_LENGTH));
    loadUserRepos();
    loadPlanUsage();
  }, [
    sessionUserId, loadUserRepos, loadPlanUsage, pendingRepoSelectionRef, setMessageText,
    nextReposRequestId, nextConvsRequestId, nextMessagesRequestId, setRepositoriesList,
    setReposLoading, setReposError, setSelectedRepo, setPendingRepoDelete, setConversationsList,
    setConvsLoading, setConvsError, setSelectedConversation, setPendingConversationCreates,
    setMessagesList, setMessagesLoading, setMessagesError, setStatusTracker, setIsStreaming,
    setChatError, setCitationDetail, setPlanUsage, setIsPlanModalOpen, setIsAddingRepo,
    setRepoAddLoading, setRepoAddError, setSelectedModel, setIsModelManuallyPicked,
  ]);

  // Repository switch resets the thread view and seeds the tracker. The effect depends on the
  // `selectedRepo` object (a retry replaces it at the same id), but the reset only runs when the
  // repository *id* actually changes, so a status-only update does not drop the open thread.
  const prevSelectedRepoIdRef = useRef<string | null>(null);
  useEffect(() => {
    const repo = selectedRepo;
    const repoId = repo?.id ?? null;
    const repoChanged = prevSelectedRepoIdRef.current !== repoId;
    prevSelectedRepoIdRef.current = repoId;

    if (repoChanged) {
      nextMessagesRequestId();
      if (repo) {
        // Drop the previous repository's threads before this one loads. A failed load would
        // otherwise leave its rows visible and selectable under the newly selected repository.
        setConversationsList([]);
        loadConversations(repo.id, nextConvsRequestId());
        setSelectedConversation(null);
        setMessagesList([]);
        setStatusTracker({
          id: repo.id,
          embeddingStatus: repo.embeddingStatus || "processing",
          indexedAt: repo.indexedAt,
          filesIndexed: repo.filesIndexed,
          chunksCount: repo.chunksCount,
          defaultBranch: repo.defaultBranch,
          primaryLanguage: repo.primaryLanguage,
        });
      } else {
        // Advance the conversation request id and clear loading/error so a pending load for a
        // just-deleted repository cannot update the list or publish an error afterwards.
        nextConvsRequestId();
        setConvsLoading(false);
        setConvsError(null);
        setConversationsList([]);
        setSelectedConversation(null);
        setMessagesList([]);
        setStatusTracker(null);
      }
      return;
    }

    // Same repository, new snapshot: refresh the status fields (a retry flips it to processing)
    // without touching the active thread or its messages.
    if (repo) {
      setStatusTracker((prev) =>
        prev && prev.id === repo.id
          ? {
              ...prev,
              embeddingStatus: repo.embeddingStatus || prev.embeddingStatus,
              indexedAt: repo.indexedAt ?? prev.indexedAt,
              filesIndexed: repo.filesIndexed ?? prev.filesIndexed,
              chunksCount: repo.chunksCount ?? prev.chunksCount,
              defaultBranch: repo.defaultBranch ?? prev.defaultBranch,
              primaryLanguage: repo.primaryLanguage ?? prev.primaryLanguage,
            }
          : prev,
      );
    }
  }, [
    selectedRepo, loadConversations, nextConvsRequestId, nextMessagesRequestId,
    setConversationsList, setConvsLoading, setConvsError, setMessagesList, setSelectedConversation,
    setStatusTracker,
  ]);

  // Thread switch: keyed on the id, not the object, so refreshing a title snapshot for the same
  // thread does not refetch its history.
  useEffect(() => {
    const requestId = nextMessagesRequestId();
    if (selectedConversationId) loadMessages(selectedConversationId, requestId);
    else setMessagesList([]);
  }, [selectedConversationId, loadMessages, nextMessagesRequestId, setMessagesList]);

  // The add-repository modal just opened.
  useEffect(() => {
    if (isAddingRepo && session) loadGithubRepos(1);
  }, [isAddingRepo, session, loadGithubRepos]);

  // Stable identities for the memoized workspace subtrees. `messageText` is component state, so
  // every keystroke re-renders this whole tree; without these the inline arrows below are new
  // functions each render, `memo` never hits, and the sidebar, every markdown message bubble and
  // all three modals re-render per character.
  const handleCitationClick = useCallback((citation: Citation) => {
    setCitationDetail(citation);
  }, [setCitationDetail]);

  const handleSuggestionClick = useCallback((prompt: string) => {
    setMessageText(prompt);
  }, [setMessageText]);

  const handleCloseCitation = useCallback(() => setCitationDetail(null), [setCitationDetail]);

  const handleDeleteRepoClick = useCallback(
    (repoId: string) => {
      setPendingRepoDelete({
        id: repoId,
        label: `${repositoriesList.find((r) => r.id === repoId)?.owner ?? ""}/${repositoriesList.find((r) => r.id === repoId)?.name ?? "repository"}`,
      });
    },
    [repositoriesList, setPendingRepoDelete],
  );

  const handleOpenAddModal = useCallback(() => setIsAddingRepo(true), [setIsAddingRepo]);
  const handleCloseAddModal = useCallback(() => setIsAddingRepo(false), [setIsAddingRepo]);
  const handleOpenPlanModal = useCallback(() => setIsPlanModalOpen(true), [setIsPlanModalOpen]);
  const handleClosePlanModal = useCallback(() => setIsPlanModalOpen(false), [setIsPlanModalOpen]);

  if (isPending) {
    return (
      <div className="flex h-screen w-full items-center justify-center bg-[#050505]">
        <Loader2 className="h-8 w-8 animate-spin text-zinc-400" />
      </div>
    );
  }

  if (!session) {
    return (
      <SignInScreen
        selectedAccessMode={selectedAccessMode}
        onSelectAccessMode={setSelectedAccessMode}
        onSignIn={handleSignIn}
      />
    );
  }

  return (
    <>
      <WorkspaceShell
      sessionUser={{
        name: session.user.name,
        email: session.user.email,
        image: session.user.image,
      }}
      repositories={repositoriesList}
      selectedRepo={selectedRepo}
      reposLoading={reposLoading}
      reposError={reposError}
      conversations={conversationsList}
      selectedConversation={selectedConversation}
      convsLoading={convsLoading}
      convsError={convsError}
      messages={messagesList}
      messagesLoading={messagesLoading}
      messagesError={messagesError}
      statusTracker={statusTracker}
      isAddingRepo={isAddingRepo}
      githubRepos={githubRepos}
      githubLoading={githubLoading}
      githubHasMore={githubHasMore}
      repoAddLoading={repoAddLoading}
      repoAddError={repoAddError}
      messageText={messageText}
      isStreaming={isStreaming}
      chatError={chatError}
      selectedCitation={citationDetail}
      onSelectRepo={setSelectedRepo}
      onDeleteRepo={handleDeleteRepoClick}
      onRetryRepo={handleRetryRepo}
      onOpenAddModal={handleOpenAddModal}
      onCloseAddModal={handleCloseAddModal}
      onAddRepo={handleAddRepo}
      onLoadMoreGithub={loadMoreGithub}
      onSelectConversation={setSelectedConversation}
      onCreateConversation={handleCreateConversation}
      creatingConversation={pendingConversationCreates > 0}
      onRetryRepos={() => void loadUserRepos()}
      onRenameConversation={handleRenameConversation}
      onDeleteConversation={handleDeleteConversation}
      onReorderRepositories={handleReorderRepositories}
      onReorderConversations={handleReorderConversations}
      onMessageChange={setMessageText}
      onSendMessage={handleSendMessage}
      onCitationClick={handleCitationClick}
      onCloseCitation={handleCloseCitation}
      onSignOut={handleSignOut}
      onSuggestionClick={handleSuggestionClick}
      onEditMessage={handleEditMessage}
      onRetryMessage={handleRetryMessage}
      onRegenerateMessage={handleRegenerateMessage}
      accessMode={userAccessMode}
      onUpgradeAccess={handleUpgradeAccess}
      planUsage={planUsage}
      isPlanModalOpen={isPlanModalOpen}
      onOpenPlanModal={handleOpenPlanModal}
      onClosePlanModal={handleClosePlanModal}
      selectedModel={activeModel}
      onSelectModel={setSelectedModel}
      manuallyPickedModel={isModelManuallyPicked}
      onManualPickModel={() => setIsModelManuallyPicked(true)}
      models={nvidiaModels}
      responseMode={responseMode}
      onResponseModeChange={setResponseMode}
      />

      <RepoDeleteDialog
        pendingDelete={pendingRepoDelete}
        onDelete={handleDeleteRepo}
        onCancel={() => setPendingRepoDelete(null)}
      />
    </>
  );
}
