import type { Dispatch, RefObject, SetStateAction } from "react";
import type {
  PlanUsageData,
  StatusTracker,
  WorkspaceRepository,
} from "../../components/workspace/types";

interface RepoActionsOptions {
  planUsage: PlanUsageData | null;
  /** Repo id the next list refresh should select, so an add can select it without a second GET. */
  pendingRepoSelectionRef: RefObject<string | null>;
  /** Live account id, so an in-flight add cannot write into a different account's state. */
  sessionUserIdRef: RefObject<string | undefined>;
  setRepositories: Dispatch<SetStateAction<WorkspaceRepository[]>>;
  setSelectedRepo: Dispatch<SetStateAction<WorkspaceRepository | null>>;
  setStatusTracker: Dispatch<SetStateAction<StatusTracker | null>>;
  setIsAddingRepo: Dispatch<SetStateAction<boolean>>;
  setRepoAddLoading: Dispatch<SetStateAction<boolean>>;
  setRepoAddError: Dispatch<SetStateAction<string>>;
  setPendingRepoDelete: Dispatch<SetStateAction<{ id: string; label: string } | null>>;
  loadUserRepos: () => Promise<void>;
  loadPlanUsage: () => Promise<void>;
}

/** Add, retry, and remove a repository, including the state each flow has to settle. */
export function useRepoActions({
  planUsage,
  pendingRepoSelectionRef,
  sessionUserIdRef,
  setRepositories,
  setSelectedRepo,
  setStatusTracker,
  setIsAddingRepo,
  setRepoAddLoading,
  setRepoAddError,
  setPendingRepoDelete,
  loadUserRepos,
  loadPlanUsage,
}: RepoActionsOptions) {
  const handleAddRepo = async (urlStr: string, branchStr?: string) => {
    // Capture before the POST. Signing out and back in while the request is in flight must not
    // hand the previous account's repository id or form/loading state to the account now on screen.
    const accountAtStart = sessionUserIdRef.current;
    const ownsAccount = () => sessionUserIdRef.current === accountAtStart;
    setRepoAddLoading(true);
    setRepoAddError("");
    try {
      const res = await fetch("/api/repos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: urlStr,
          branch: branchStr ? branchStr.trim() : undefined,
        }),
      });

      // Read the status first: a rejected body is still parsed, but never before `res.ok` is known.
      if (!res.ok) {
        const data = await res.json();
        if (!ownsAccount()) return;
        const isLimitReached =
          res.status === 403 &&
          (data.code === "REPOSITORY_LIMIT_REACHED" ||
            (typeof data.error === "string" &&
              data.error.toLowerCase().includes("repository limit")));
        if (isLimitReached) {
          const nextTier = planUsage?.plan === "free" ? "Hobby" : "Enterprise";
          setRepoAddError(`Repository limit reached.\nUpgrade to ${nextTier} to add more repositories.`);
        } else {
          setRepoAddError(data.error || "Failed to add repository");
        }
        return;
      }

      const data = await res.json();
      if (!ownsAccount()) return;
      setIsAddingRepo(false);
      await loadPlanUsage();

      if (!ownsAccount()) return;

      // Immediately set status tracker to show ingestion progress in chat window
      setStatusTracker({
        id: data.repositoryId,
        embeddingStatus: data.status || "processing",
        indexedAt: null,
        filesIndexed: 0,
        chunksCount: 0,
      });

      // Refetch through the shared loader: a failed GET then surfaces as a retryable list error
      // instead of being swallowed, and the loader selects the new repository by id, so the
      // successful POST is never repeated just to refresh.
      pendingRepoSelectionRef.current = data.repositoryId;
      await loadUserRepos();
    } catch (err) {
      if (!ownsAccount()) return;
      setRepoAddError(
        err instanceof Error && err.message ? err.message : "An unexpected error occurred",
      );
    } finally {
      // The account reset zeroes this lock; an old add settling must not clear a new add's spinner.
      if (ownsAccount()) setRepoAddLoading(false);
    }
  };

  const handleRetryRepo = async (repo: WorkspaceRepository) => {
    try {
      const res = await fetch("/api/repos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // The indexed branch must travel with the retry. Without it the server defaults to `main`,
        // and a repository indexed on `staging` is rejected with 409 because the row is shared.
        body: JSON.stringify({ url: repo.url, branch: repo.defaultBranch }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Could not restart indexing.");
      }
      // Update local state to processing immediately, but only move the selected repository's
      // tracker when this retry actually targets the selected repository. Retrying another row
      // must not replace the selected repository's ingestion tracker.
      setRepositories((prev) =>
        prev.map((r) => (r.id === repo.id ? { ...r, embeddingStatus: "processing" } : r)),
      );
      // Guard against the *live* selection at update time, not the selection captured before the
      // POST: the user may have switched repositories while the retry was in flight.
      setStatusTracker((prev) =>
        prev && prev.id === repo.id
          ? { id: repo.id, embeddingStatus: "processing", indexedAt: repo.indexedAt }
          : prev,
      );
      setSelectedRepo((prev) =>
        prev && prev.id === repo.id ? { ...prev, embeddingStatus: "processing" } : prev,
      );
    } catch (err) {
      console.error("Failed to retry repository indexing:", err);
      throw err;
    }
  };

  const handleDeleteRepo = async (repoId: string) => {
    // Defer clearing selection/tracking state until the DELETE actually succeeds, so a failed
    // removal leaves the user's selected repository and status tracker intact.
    const res = await fetch(`/api/repos/${repoId}`, { method: "DELETE" });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || "Could not remove this repository.");
    }
    setPendingRepoDelete(null);
    // Compare inside the updater, not against the render-time closure: the user may have selected
    // another repository while the DELETE was in flight, and that selection must survive.
    setStatusTracker((prev) => (prev && prev.id === repoId ? null : prev));
    setSelectedRepo((prev) => (prev && prev.id === repoId ? null : prev));
    await Promise.all([loadUserRepos(), loadPlanUsage()]);
  };

  return { handleAddRepo, handleRetryRepo, handleDeleteRepo };
}
