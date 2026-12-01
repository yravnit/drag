import type { Dispatch, RefObject, SetStateAction } from "react";
import type {
  PlanUsageData,
  StatusTracker,
  WorkspaceRepository,
} from "../../components/workspace/types";

interface RepoActionsOptions {
  planUsage: PlanUsageData | null;
  selectedRepo: WorkspaceRepository | null;
  statusTracker: StatusTracker | null;
  /** Order the server last acknowledged; refreshed after every list fetch. */
  confirmedRepoOrderRef: RefObject<string[]>;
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
  selectedRepo,
  statusTracker,
  confirmedRepoOrderRef,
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
      setIsAddingRepo(false);
      await loadPlanUsage();

      // Immediately set status tracker to show ingestion progress in chat window
      setStatusTracker({
        id: data.repositoryId,
        embeddingStatus: data.status || "processing",
        indexedAt: null,
        filesIndexed: 0,
        chunksCount: 0,
      });

      // Fetch refreshed repo list and select the newly added repo
      const res2 = await fetch("/api/repos");
      if (res2.ok) {
        const list = (await res2.json()) as WorkspaceRepository[];
        setRepositories(list);
        confirmedRepoOrderRef.current = list.map((repo) => repo.id);
        const found = list.find((r) => r.id === data.repositoryId);
        if (found) {
          setSelectedRepo(found);
        }
      }
    } catch (err) {
      setRepoAddError(
        err instanceof Error && err.message ? err.message : "An unexpected error occurred",
      );
    } finally {
      setRepoAddLoading(false);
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
      if (selectedRepo?.id === repo.id) {
        setStatusTracker({
          id: repo.id,
          embeddingStatus: "processing",
          indexedAt: repo.indexedAt,
        });
        setSelectedRepo((prev) => (prev ? { ...prev, embeddingStatus: "processing" } : null));
      }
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
    if (statusTracker?.id === repoId) {
      setStatusTracker(null);
    }
    if (selectedRepo?.id === repoId) {
      setSelectedRepo(null);
    }
    await Promise.all([loadUserRepos(), loadPlanUsage()]);
  };

  return { handleAddRepo, handleRetryRepo, handleDeleteRepo };
}
