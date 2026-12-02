import { useEffect } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { StatusTracker, WorkspaceRepository } from "../../components/workspace/types";

interface RepoStatusPollingOptions {
  statusTracker: StatusTracker | null;
  setStatusTracker: Dispatch<SetStateAction<StatusTracker | null>>;
  setRepositories: Dispatch<SetStateAction<WorkspaceRepository[]>>;
}

/**
 * Fetch status once for the selected repository, then poll only while indexing is still active.
 * A ready repository never had its status fetched at all, so storage, file/chunk counts and the
 * commit SHA stayed empty after a reload: `/api/repos` does not return them.
 */
export function useRepoStatusPolling({
  statusTracker,
  setStatusTracker,
  setRepositories,
}: RepoStatusPollingOptions) {
  // Derived so the effect depends on primitives: the response replaces the whole tracker, so
  // depending on the object itself would tear down and restart the poll on every response.
  const trackedRepoId = statusTracker?.id ?? null;
  const trackedStatus = statusTracker?.embeddingStatus ?? null;

  useEffect(() => {
    if (!trackedRepoId) return;

    let cancelled = false;
    const repoId = trackedRepoId;

    const applyStatus = (data: StatusTracker) => {
      if (cancelled) return;
      setStatusTracker((prev) => (prev && prev.id === repoId ? data : prev));
      setRepositories((prev) =>
        prev.map((r) =>
          r.id === repoId
            ? {
                ...r,
                embeddingStatus: data.embeddingStatus,
                indexedAt: data.indexedAt,
                filesIndexed: data.filesIndexed,
                chunksCount: data.chunksCount,
                defaultBranch: data.defaultBranch ?? r.defaultBranch,
                primaryLanguage: data.primaryLanguage ?? r.primaryLanguage,
                headCommitSha: data.headCommitSha ?? r.headCommitSha,
                totalSizeBytes: data.totalSizeBytes ?? r.totalSizeBytes,
              }
            : r,
        ),
      );
    };

    const fetchStatus = async (): Promise<boolean> => {
      try {
        const res = await fetch(`/api/repos/${repoId}/status`);
        if (!res.ok) return false;
        applyStatus(await res.json());
        return true;
      } catch (err) {
        console.error("Error fetching repository status:", err);
        return false;
      }
    };

    // Poll only while work is outstanding; a terminal status has nothing left to watch.
    const isActive = trackedStatus !== "ready" && trackedStatus !== "failed";

    // A terminal status gets one read. If that read fails (transient network/5xx), retry a bounded
    // number of times instead of giving up on the first miss; a successful read stops the poll.
    const MAX_TERMINAL_READS = 3;
    let terminalReads = 0;

    // Self-scheduling instead of setInterval: a slow request cannot overlap the next poll, so a
    // stale response can never apply after a newer one.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      const ok = await fetchStatus();
      if (cancelled) return;
      if (isActive) {
        timer = setTimeout(tick, 2000);
        return;
      }
      if (ok) return;
      terminalReads += 1;
      if (terminalReads >= MAX_TERMINAL_READS) return;
      timer = setTimeout(tick, 2000);
    };
    void tick();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [trackedRepoId, trackedStatus, setStatusTracker, setRepositories]);
}
