// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { createRoot } from "react-dom/client";
import { act } from "react";
import { RepoList } from "../RepoList";
import type { WorkspaceRepository } from "../types";

let container: HTMLDivElement | null = null;
let root: ReturnType<typeof createRoot> | null = null;

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  container = null;
  root = null;
});

function repo(id: string, name: string): WorkspaceRepository {
  return {
    id,
    owner: "owner",
    name,
    url: `https://github.com/owner/${name}`,
    defaultBranch: "main",
    embeddingStatus: "ready",
  } as WorkspaceRepository;
}

function renderList(onReorder: (ids: string[]) => void) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() =>
    root?.render(
      <RepoList
        repositories={[repo("a", "alpha"), repo("b", "beta"), repo("c", "gamma")]}
        selectedRepo={null}
        onSelectRepo={() => {}}
        onDeleteRepo={() => {}}
        onRetryRepo={() => {}}
        onOpenAddModal={() => {}}
        onReorderRepositories={onReorder}
      />,
    ),
  );
  return container;
}

describe("useReorderList keyboard path", () => {
  it("moves a row down with ArrowDown and announces it", () => {
    const onReorder = vi.fn();
    const el = renderList(onReorder);
    const handle = el.querySelector<HTMLButtonElement>('button[aria-label^="Reorder owner/alpha"]');
    expect(handle).not.toBeNull();

    act(() => {
      handle?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });

    expect(onReorder).toHaveBeenCalledWith(["b", "a", "c"]);
    expect(el.textContent).toContain("Moved owner/alpha to position 2 of 3.");
  });

  it("does nothing at the boundary", () => {
    const onReorder = vi.fn();
    const el = renderList(onReorder);
    const handle = el.querySelector<HTMLButtonElement>('button[aria-label^="Reorder owner/alpha"]');

    act(() => {
      handle?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    });

    expect(onReorder).not.toHaveBeenCalled();
  });
});
