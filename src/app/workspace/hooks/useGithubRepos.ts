import { useCallback, useRef, useState } from "react";
import type { GithubRepoOption } from "../../components/workspace/types";

/**
 * GitHub repository picker catalog. A full page is the only signal the API gives that another
 * exists, so "Load more" is hidden after a short page.
 */
export function useGithubRepos() {
  const [githubRepos, setGithubRepos] = useState<GithubRepoOption[]>([]);
  const [githubLoading, setGithubLoading] = useState(false);
  const [githubHasMore, setGithubHasMore] = useState(true);
  // Only read by the "Load more" handler, never rendered, so it must not be state.
  const githubPageRef = useRef(1);

  const loadGithubRepos = useCallback(async (page = 1) => {
    setGithubLoading(true);
    try {
      const res = await fetch(`/api/github/repos?page=${page}&per_page=15`);
      if (res.ok) {
        const data = await res.json();
        if (page === 1) {
          setGithubRepos(data);
        } else {
          setGithubRepos((prev) => [...prev, ...data]);
        }
        githubPageRef.current = page;
        setGithubHasMore(Array.isArray(data) && data.length === 15);
      }
    } catch (err) {
      console.error("Failed to fetch Github repositories:", err);
    } finally {
      setGithubLoading(false);
    }
  }, []);

  const loadMoreGithub = useCallback(
    () => loadGithubRepos(githubPageRef.current + 1),
    [loadGithubRepos],
  );

  return { githubRepos, githubLoading, githubHasMore, loadGithubRepos, loadMoreGithub };
}
