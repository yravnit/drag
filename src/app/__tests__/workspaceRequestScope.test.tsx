// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createRoot } from "react-dom/client";
import { act } from "react";

const mockUseSession = vi.fn();

type Message = { id: string; content: string };

/** The subset of WorkspaceShell props these tests drive. */
interface ShellProps {
  isStreaming?: boolean;
  creatingConversation?: boolean;
  onCreateConversation?: () => void | Promise<void>;
  conversations: Array<{ id: string; title: string; repositoryId: string }>;
  messages: Message[];
  messagesLoading: boolean;
  convsLoading: boolean;
  onSelectRepo: (repo: unknown) => void;
  onSelectConversation: (conv: unknown) => void;
  onMessageChange: (text: string) => void;
  onSendMessage: (event: unknown) => Promise<void>;
  onRetryMessage?: (message: unknown) => void | Promise<void>;
  onEditMessage?: (content: string, messageId?: string) => void;
  selectedModel?: string;
  models?: Array<{ id: string; latencyMs: number | null }>;
  onSelectModel?: (modelId: string) => void;
  onManualPickModel?: () => void;
}

/** Props the workspace shell last received, so tests can drive selection directly. */
let shellProps = {} as ShellProps;

vi.mock("@/lib/auth/client", () => ({
  useSession: () => mockUseSession(),
  signIn: { social: vi.fn() },
  signOut: vi.fn(),
}));

vi.mock("../components/workspace/WorkspaceShell", () => ({
  WorkspaceShell: (props: unknown) => {
    shellProps = props as ShellProps;
    return null;
  },
}));

vi.mock("../components/workspace/ConfirmDialog", () => ({
  ConfirmDialog: () => null,
}));

import Home from "../workspace/page";

type Route = () => Promise<unknown>;

let routes: Record<string, Route>;
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

/** A promise the test resolves by hand, so an in-flight request can be held open. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const REPO_ONE = { id: "repo-1", owner: "a", name: "one", defaultBranch: "main" };
const REPO_TWO = { id: "repo-2", owner: "a", name: "two", defaultBranch: "main" };

beforeEach(() => {
  routes = {};
  shellProps = {} as ShellProps;
  mockUseSession.mockReturnValue({
    data: { user: { id: "u1", name: "n", email: "e", image: null } },
    isPending: false,
  });

  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const path = String(url).split("?")[0];
      const route = routes[path];
      if (!route) throw new Error(`unrouted fetch: ${url}`);
      return { ok: true, json: async () => route() } as unknown as Response;
    }),
  );

  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  vi.unstubAllGlobals();
});

async function mount() {
  await act(async () => {
    root.render(<Home />);
  });
}

function stubCommonRoutes() {
  routes["/api/repos"] = async () => [REPO_ONE, REPO_TWO];
  routes["/api/user/plan"] = async () => ({
    plan: "free",
    entitlements: {},
    usage: {},
  });
  routes["/api/auth/access-mode"] = async () => ({ accessMode: "full" });
  routes["/api/repos/repo-1/status"] = async () => ({ id: "repo-1", embeddingStatus: "ready" });
  routes["/api/repos/repo-2/status"] = async () => ({ id: "repo-2", embeddingStatus: "ready" });
}

describe("workspace request scoping", () => {
  it("keeps the conversation load alive when selecting a repository clears the thread", async () => {
    stubCommonRoutes();

    const held = deferred<unknown>();
    let conversationCalls = 0;
    routes["/api/conversations"] = async () => {
      conversationCalls++;
      // The load for the newly selected repository is held open while the message effect for the
      // cleared thread runs. A shared request counter discarded this response and left
      // `convsLoading` stuck on.
      return conversationCalls === 1 ? held.promise : [];
    };
    routes["/api/conversations/convo-1/messages"] = async () => [];

    await mount();

    await act(async () => {
      shellProps.onSelectRepo(REPO_ONE);
    });

    // The repository effect cleared `selectedConversation`, which ran the message effect. The
    // conversation request must still be the current one.
    expect(conversationCalls).toBe(1);

    await act(async () => {
      held.resolve([{ id: "convo-1", title: "Thread one", repositoryId: "repo-1" }]);
    });

    expect(shellProps.conversations).toHaveLength(1);
    expect(shellProps.convsLoading).toBe(false);
  });

  it("does not strand the current thread when a superseded stream finishes", async () => {
    stubCommonRoutes();
    routes["/api/conversations"] = async () => [
      { id: "convo-1", title: "Thread one", repositoryId: "repo-1" },
      { id: "convo-2", title: "Thread two", repositoryId: "repo-1" },
    ];
    routes["/api/conversations/convo-1/messages"] = async () => [
      { id: "m1", role: "user", content: "first thread" },
    ];
    routes["/api/conversations/convo-2/messages"] = async () => [
      { id: "m2", role: "user", content: "second thread" },
    ];

    const streamDone = deferred<void>();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const path = String(url).split("?")[0];
        if (path === "/api/chat") {
          return {
            ok: true,
            body: new ReadableStream({
              start(controller) {
                controller.enqueue(new TextEncoder().encode("answer"));
                void streamDone.promise.then(() => controller.close());
              },
            }),
          } as unknown as Response;
        }
        const route = routes[path];
        if (!route) throw new Error(`unrouted fetch: ${url}`);
        void init;
        return { ok: true, json: async () => route() } as unknown as Response;
      }),
    );

    await mount();
    await act(async () => {
      shellProps.onSelectRepo(REPO_ONE);
    });
    await act(async () => {
      shellProps.onSelectConversation({ id: "convo-2", title: "Thread two", repositoryId: "repo-1" });
    });

    // Not awaited: the send only settles once the stream closes, which is released below.
    await act(async () => {
      shellProps.onMessageChange("ask something");
    });
    await act(async () => {
      void shellProps.onSendMessage({ preventDefault: () => {} });
    });

    // The user moves to another thread while the answer is still streaming.
    await act(async () => {
      shellProps.onSelectConversation({ id: "convo-1", title: "Thread one", repositoryId: "repo-1" });
    });
    expect(shellProps.messagesLoading).toBe(false);

    await act(async () => {
      streamDone.resolve();
    });

    // The stream's completion reloads its own (now stale) thread. That call must be rejected
    // before it sets loading state, or this thread shows a spinner forever.
    expect(shellProps.messagesLoading).toBe(false);
    expect(shellProps.messages.map((m) => m.content)).toEqual(["first thread"]);
  });

  it("does not reload old repository conversations when repository is switched during stream", async () => {
    stubCommonRoutes();
    const repo1Convs = [{ id: "c1", title: "Repo 1 Thread", repositoryId: "repo-1" }];
    const repo2Convs = [{ id: "c2", title: "Repo 2 Thread", repositoryId: "repo-2" }];

    let repo1FetchCount = 0;
    routes["/api/conversations"] = async () => repo1Convs;
    routes["/api/conversations/c1/messages"] = async () => [];

    const streamDone = deferred<void>();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const fullUrl = String(url);
        const path = fullUrl.split("?")[0];
        if (path === "/api/chat") {
          return {
            ok: true,
            body: new ReadableStream({
              start(controller) {
                controller.enqueue(new TextEncoder().encode("streaming answer"));
                void streamDone.promise.then(() => controller.close());
              },
            }),
          } as unknown as Response;
        }
        if (path === "/api/conversations") {
          if (fullUrl.includes("repositoryId=repo-1")) {
            repo1FetchCount++;
            return { ok: true, json: async () => repo1Convs } as unknown as Response;
          }
          if (fullUrl.includes("repositoryId=repo-2")) {
            return { ok: true, json: async () => repo2Convs } as unknown as Response;
          }
        }
        const route = routes[path];
        if (!route) throw new Error(`unrouted fetch: ${url}`);
        void init;
        return { ok: true, json: async () => route() } as unknown as Response;
      }),
    );

    await mount();
    await act(async () => {
      shellProps.onSelectRepo(REPO_ONE);
    });
    await act(async () => {
      shellProps.onSelectConversation(repo1Convs[0]);
    });

    await act(async () => {
      shellProps.onMessageChange("hello world");
    });
    await act(async () => {
      void shellProps.onSendMessage({ preventDefault: () => {} });
    });

    expect(repo1FetchCount).toBe(1);

    // Switch to REPO_TWO while stream is in flight
    await act(async () => {
      shellProps.onSelectRepo(REPO_TWO);
    });

    expect(shellProps.conversations).toEqual(repo2Convs);

    // Complete the stream
    await act(async () => {
      streamDone.resolve();
    });

    // Old repo 1 conversations should not have been re-fetched or replaced repo 2's list
    expect(repo1FetchCount).toBe(1);
    expect(shellProps.conversations).toEqual(repo2Convs);
  });

  it("does not roll back a newer successful edit when an earlier overlapping edit fails", async () => {
    stubCommonRoutes();
    const repo1Convs = [{ id: "convo-1", title: "Thread one", repositoryId: "repo-1" }];
    const initialMessages = [
      { id: "msg-1", role: "user", content: "Original prompt", status: "completed" },
    ];
    routes["/api/conversations"] = async () => repo1Convs;
    routes["/api/conversations/convo-1/messages"] = async () => initialMessages;

    const patch1 = deferred<{ ok: boolean; status: number }>();
    const patch2 = deferred<{ ok: boolean; status: number }>();
    let patchCount = 0;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown, init?: RequestInit) => {
        const fullUrl = String(url);
        const path = fullUrl.split("?")[0];
        if (init?.method === "PATCH") {
          patchCount++;
          if (patchCount === 1) {
            const res = await patch1.promise;
            return { ok: res.ok, status: res.status, json: async () => ({}) } as unknown as Response;
          }
          if (patchCount === 2) {
            const res = await patch2.promise;
            return { ok: res.ok, status: res.status, json: async () => ({}) } as unknown as Response;
          }
        }
        const route = routes[path];
        if (!route) throw new Error(`unrouted fetch: ${url}`);
        return { ok: true, json: async () => route() } as unknown as Response;
      }),
    );

    await mount();
    await act(async () => {
      shellProps.onSelectRepo(REPO_ONE);
    });
    await act(async () => {
      shellProps.onSelectConversation(repo1Convs[0]);
    });

    expect(shellProps.messages[0].content).toBe("Original prompt");

    // First edit: "Prompt edit 1" (held open in patch1)
    await act(async () => {
      void shellProps.onEditMessage?.("Prompt edit 1", "msg-1");
    });
    expect(shellProps.messages[0].content).toBe("Prompt edit 1");

    // Second edit while first is pending: "Prompt edit 2" (held open in patch2)
    await act(async () => {
      void shellProps.onEditMessage?.("Prompt edit 2", "msg-1");
    });
    expect(shellProps.messages[0].content).toBe("Prompt edit 2");

    // Second edit succeeds
    await act(async () => {
      patch2.resolve({ ok: true, status: 200 });
    });
    expect(shellProps.messages[0].content).toBe("Prompt edit 2");

    // First edit subsequently fails
    await act(async () => {
      patch1.resolve({ ok: false, status: 500 });
    });

    // Stale rollback should NOT restore "Original prompt"
    expect(shellProps.messages[0].content).toBe("Prompt edit 2");
  });

  it("does not roll back a newer successful edit when an earlier overlapping edit suffers a network error", async () => {
    stubCommonRoutes();
    const repo1Convs = [{ id: "convo-1", title: "Thread one", repositoryId: "repo-1" }];
    const initialMessages = [
      { id: "msg-1", role: "user", content: "Original prompt", status: "completed" },
    ];
    routes["/api/conversations"] = async () => repo1Convs;
    routes["/api/conversations/convo-1/messages"] = async () => initialMessages;

    const patch1 = deferred<{ ok: boolean; status: number }>();
    const patch2 = deferred<{ ok: boolean; status: number }>();
    let patchCount = 0;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown, init?: RequestInit) => {
        const fullUrl = String(url);
        const path = fullUrl.split("?")[0];
        if (init?.method === "PATCH") {
          patchCount++;
          if (patchCount === 1) {
            await patch1.promise;
            throw new Error("Network connection dropped");
          }
          if (patchCount === 2) {
            const res = await patch2.promise;
            return { ok: res.ok, status: res.status, json: async () => ({}) } as unknown as Response;
          }
        }
        const route = routes[path];
        if (!route) throw new Error(`unrouted fetch: ${url}`);
        return { ok: true, json: async () => route() } as unknown as Response;
      }),
    );

    await mount();
    await act(async () => {
      shellProps.onSelectRepo(REPO_ONE);
    });
    await act(async () => {
      shellProps.onSelectConversation(repo1Convs[0]);
    });

    expect(shellProps.messages[0].content).toBe("Original prompt");

    // First edit: "Prompt edit 1" (held open in patch1)
    await act(async () => {
      void shellProps.onEditMessage?.("Prompt edit 1", "msg-1");
    });
    expect(shellProps.messages[0].content).toBe("Prompt edit 1");

    // Second edit while first is pending: "Prompt edit 2" (held open in patch2)
    await act(async () => {
      void shellProps.onEditMessage?.("Prompt edit 2", "msg-1");
    });
    expect(shellProps.messages[0].content).toBe("Prompt edit 2");

    // Second edit succeeds
    await act(async () => {
      patch2.resolve({ ok: true, status: 200 });
    });
    expect(shellProps.messages[0].content).toBe("Prompt edit 2");

    // First edit subsequently rejects with network error
    await act(async () => {
      patch1.resolve({ ok: false, status: 0 });
    });

    // Stale network-error rollback should NOT restore "Original prompt"
    expect(shellProps.messages[0].content).toBe("Prompt edit 2");
  });

  it("reloads saved ids after a 5xx so a retry reuses the failed turn instead of re-inserting the prompt", async () => {
    stubCommonRoutes();
    const repo1Convs = [{ id: "convo-1", title: "Thread one", repositoryId: "repo-1" }];
    const savedMessages = [
      { id: "srv-user-1", role: "user", content: "the question", status: "completed" },
      { id: "srv-a-1", role: "assistant", content: "", status: "failed" },
    ];
    routes["/api/conversations"] = async () => repo1Convs;
    routes["/api/conversations/convo-1/messages"] = async () => savedMessages;

    const chatBodies: Array<Record<string, unknown>> = [];
    let chatCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown, init?: RequestInit) => {
        const path = String(url).split("?")[0];
        if (path === "/api/chat") {
          chatCalls++;
          chatBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
          if (chatCalls === 1) {
            return {
              ok: false,
              status: 500,
              json: async () => ({ error: "Generation failed", saved: true }),
            } as unknown as Response;
          }
          return {
            ok: true,
            body: new ReadableStream({
              start(controller) {
                controller.enqueue(new TextEncoder().encode("answer"));
                controller.close();
              },
            }),
          } as unknown as Response;
        }
        const route = routes[path];
        if (!route) throw new Error(`unrouted fetch: ${url}`);
        return { ok: true, json: async () => route() } as unknown as Response;
      }),
    );

    await mount();
    await act(async () => {
      shellProps.onSelectRepo(REPO_ONE);
    });
    await act(async () => {
      shellProps.onSelectConversation(repo1Convs[0]);
    });
    await act(async () => {
      shellProps.onMessageChange("the question");
    });
    await act(async () => {
      await shellProps.onSendMessage({ preventDefault: () => {} });
    });

    // The 5xx reload replaced the local `temp-*` bubbles with the server's saved rows.
    expect(shellProps.messages.map((m) => m.id)).toEqual(["srv-user-1", "srv-a-1"]);

    const failed = shellProps.messages.find((m) => m.id === "srv-a-1");
    await act(async () => {
      await shellProps.onRetryMessage?.(failed);
    });

    // Retry carries the saved id and `isRetry`, so the server reuses the failed turn rather than
    // inserting the user prompt a second time.
    expect(chatBodies[1]).toMatchObject({ isRetry: true, retryMessageId: "srv-a-1" });
  });

  it("sends the fastest catalog model for the implicit default and omits it for an explicit default", async () => {
    stubCommonRoutes();
    routes["/api/nvidia-models"] = async () => ({
      models: [
        { id: "meta/llama-3.3-70b", latencyMs: 1420 },
        { id: "nvidia/nemotron-3-super", latencyMs: 310 },
      ],
    });
    const repo1Convs = [{ id: "convo-1", title: "Thread one", repositoryId: "repo-1" }];
    routes["/api/conversations"] = async () => repo1Convs;
    routes["/api/conversations/convo-1/messages"] = async () => [];

    const chatBodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown, init?: RequestInit) => {
        const path = String(url).split("?")[0];
        if (path === "/api/chat") {
          chatBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
          return {
            ok: true,
            body: new ReadableStream({
              start(controller) {
                controller.enqueue(new TextEncoder().encode("answer"));
                controller.close();
              },
            }),
          } as unknown as Response;
        }
        const route = routes[path];
        if (!route) throw new Error(`unrouted fetch: ${url}`);
        return { ok: true, json: async () => route() } as unknown as Response;
      }),
    );

    await mount();
    await act(async () => {
      shellProps.onSelectRepo(REPO_ONE);
    });
    await act(async () => {
      shellProps.onSelectConversation(repo1Convs[0]);
    });

    // The catalog has loaded, so the implicit default is the fastest verified model.
    await act(async () => {
      shellProps.onMessageChange("first question");
    });
    await act(async () => {
      await shellProps.onSendMessage({ preventDefault: () => {} });
    });
    expect(chatBodies[0].model).toBe("nvidia/nemotron-3-super");

    // An explicit pick of "default" keeps the configured default and omits `model` entirely.
    await act(async () => {
      shellProps.onManualPickModel?.();
      shellProps.onSelectModel?.("default");
    });
    await act(async () => {
      shellProps.onMessageChange("second question");
    });
    await act(async () => {
      await shellProps.onSendMessage({ preventDefault: () => {} });
    });
    expect(chatBodies[1].model).toBeUndefined();
  });

  it("does not let the previous account's stream clear the new account's streaming lock", async () => {
    stubCommonRoutes();
    const repo1Convs = [{ id: "convo-1", title: "Thread one", repositoryId: "repo-1" }];
    routes["/api/conversations"] = async () => repo1Convs;
    routes["/api/conversations/convo-1/messages"] = async () => [];

    const firstClose = deferred<void>();
    const secondClose = deferred<void>();
    let chatCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown, init?: RequestInit) => {
        const path = String(url).split("?")[0];
        if (path === "/api/chat") {
          chatCalls++;
          const gate = chatCalls === 1 ? firstClose : secondClose;
          return {
            ok: true,
            body: new ReadableStream({
              start(controller) {
                controller.enqueue(new TextEncoder().encode("answer"));
                void gate.promise.then(() => controller.close());
              },
            }),
          } as unknown as Response;
        }
        const route = routes[path];
        if (!route) throw new Error(`unrouted fetch: ${url}`);
        void init;
        return { ok: true, json: async () => route() } as unknown as Response;
      }),
    );

    await mount();
    await act(async () => {
      shellProps.onSelectRepo(REPO_ONE);
    });
    await act(async () => {
      shellProps.onSelectConversation(repo1Convs[0]);
    });
    await act(async () => {
      shellProps.onMessageChange("account one question");
    });
    await act(async () => {
      void shellProps.onSendMessage({ preventDefault: () => {} });
    });
    expect(shellProps.isStreaming).toBe(true);

    // Account one signs out and account two signs in on the same mounted page.
    mockUseSession.mockReturnValue({
      data: { user: { id: "u2", name: "n2", email: "e2", image: null } },
      isPending: false,
    });
    await act(async () => {
      shellProps.onMessageChange("trigger");
    });
    expect(shellProps.isStreaming).toBe(false);

    await act(async () => {
      shellProps.onSelectRepo(REPO_ONE);
    });
    await act(async () => {
      shellProps.onSelectConversation(repo1Convs[0]);
    });
    await act(async () => {
      shellProps.onMessageChange("account two question");
    });
    await act(async () => {
      void shellProps.onSendMessage({ preventDefault: () => {} });
    });
    expect(shellProps.isStreaming).toBe(true);

    // Account one's stream settles now. It must not release account two's lock.
    await act(async () => {
      firstClose.resolve();
    });
    expect(shellProps.isStreaming).toBe(true);

    await act(async () => {
      secondClose.resolve();
    });
    expect(shellProps.isStreaming).toBe(false);
  });

  it("does not let the previous account's create release the new account's create lock", async () => {
    stubCommonRoutes();
    const repo1Convs = [{ id: "convo-1", title: "Thread one", repositoryId: "repo-1" }];
    routes["/api/conversations/convo-1/messages"] = async () => [];
    routes["/api/conversations/c-2/messages"] = async () => [];

    const firstCreate = deferred<void>();
    const secondCreate = deferred<void>();
    let createCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown, init?: RequestInit) => {
        const path = String(url).split("?")[0];
        if (path === "/api/conversations" && init?.method === "POST") {
          createCalls++;
          const gate = createCalls === 1 ? firstCreate : secondCreate;
          await gate.promise;
          return {
            ok: true,
            json: async () => ({ conversationId: `c-${createCalls}`, title: `New ${createCalls}` }),
          } as unknown as Response;
        }
        if (path === "/api/conversations") {
          return { ok: true, json: async () => repo1Convs } as unknown as Response;
        }
        const route = routes[path];
        if (!route) throw new Error(`unrouted fetch: ${url}`);
        void init;
        return { ok: true, json: async () => route() } as unknown as Response;
      }),
    );

    await mount();
    await act(async () => {
      shellProps.onSelectRepo(REPO_ONE);
    });
    await act(async () => {
      void shellProps.onCreateConversation?.();
    });
    expect(shellProps.creatingConversation).toBe(true);

    // Account one signs out and account two signs in on the same mounted page.
    mockUseSession.mockReturnValue({
      data: { user: { id: "u2", name: "n2", email: "e2", image: null } },
      isPending: false,
    });
    await act(async () => {
      shellProps.onMessageChange("trigger");
    });
    expect(shellProps.creatingConversation).toBe(false);

    await act(async () => {
      shellProps.onSelectRepo(REPO_TWO);
    });
    await act(async () => {
      void shellProps.onCreateConversation?.();
    });
    expect(shellProps.creatingConversation).toBe(true);

    // Account one's create settles now. It must not release account two's create lock.
    await act(async () => {
      firstCreate.resolve();
    });
    expect(shellProps.creatingConversation).toBe(true);

    await act(async () => {
      secondCreate.resolve();
    });
    expect(shellProps.creatingConversation).toBe(false);
  });

  it("restores the latest saved edit when a later overlapping edit fails", async () => {
    stubCommonRoutes();
    const repo1Convs = [{ id: "convo-1", title: "Thread one", repositoryId: "repo-1" }];
    const initialMessages = [
      { id: "msg-1", role: "user", content: "Original prompt", status: "completed" },
    ];
    routes["/api/conversations"] = async () => repo1Convs;
    routes["/api/conversations/convo-1/messages"] = async () => initialMessages;

    const firstPatch = deferred<void>();
    const secondPatch = deferred<{ ok: boolean; status: number }>();
    let patchCount = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown, init?: RequestInit) => {
        const path = String(url).split("?")[0];
        if (init?.method === "PATCH") {
          patchCount++;
          if (patchCount === 1) {
            await firstPatch.promise;
            return { ok: true, status: 200, json: async () => ({}) } as unknown as Response;
          }
          const res = await secondPatch.promise;
          return { ok: res.ok, status: res.status, json: async () => ({}) } as unknown as Response;
        }
        const route = routes[path];
        if (!route) throw new Error(`unrouted fetch: ${url}`);
        return { ok: true, json: async () => route() } as unknown as Response;
      }),
    );

    await mount();
    await act(async () => {
      shellProps.onSelectRepo(REPO_ONE);
    });
    await act(async () => {
      shellProps.onSelectConversation(repo1Convs[0]);
    });
    expect(shellProps.messages[0].content).toBe("Original prompt");

    // First edit held open; the second is queued behind it.
    await act(async () => {
      void shellProps.onEditMessage?.("First saved", "msg-1");
    });
    await act(async () => {
      void shellProps.onEditMessage?.("Second failed", "msg-1");
    });
    expect(shellProps.messages[0].content).toBe("Second failed");

    // The first write succeeds, then the queued second write fails.
    await act(async () => {
      firstPatch.resolve();
    });
    await act(async () => {
      secondPatch.resolve({ ok: false, status: 500 });
    });

    // The failed later edit restores the last server-confirmed text, not the pre-edit original.
    expect(shellProps.messages[0].content).toBe("First saved");
  });

  it("reloads saved ids when a send drops before headers but the server saved the turn", async () => {
    stubCommonRoutes();
    const repo1Convs = [{ id: "convo-1", title: "Thread one", repositoryId: "repo-1" }];
    const savedMessages = [
      { id: "srv-user-1", role: "user", content: "the question", status: "completed" },
      { id: "srv-a-1", role: "assistant", content: "", status: "failed" },
    ];
    routes["/api/conversations"] = async () => repo1Convs;
    let messageLoads = 0;
    routes["/api/conversations/convo-1/messages"] = async () => {
      messageLoads++;
      return messageLoads === 1 ? [] : savedMessages;
    };

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown, init?: RequestInit) => {
        const path = String(url).split("?")[0];
        if (path === "/api/chat") throw new Error("connection dropped before headers");
        const route = routes[path];
        if (!route) throw new Error(`unrouted fetch: ${url}`);
        void init;
        return { ok: true, json: async () => route() } as unknown as Response;
      }),
    );

    await mount();
    await act(async () => {
      shellProps.onSelectRepo(REPO_ONE);
    });
    await act(async () => {
      shellProps.onSelectConversation(repo1Convs[0]);
    });
    await act(async () => {
      shellProps.onMessageChange("the question");
    });
    await act(async () => {
      await shellProps.onSendMessage({ preventDefault: () => {} });
    });

    // The failed send reloaded and replaced the temp bubbles with the rows the server stored, so
    // a later Retry reuses the saved failed turn instead of inserting the prompt again.
    expect(shellProps.messages.map((m) => m.id)).toEqual(["srv-user-1", "srv-a-1"]);
  });

  it("restores the question when a failed send reloads unfamiliar older rows", async () => {
    stubCommonRoutes();
    const repo1Convs = [{ id: "convo-1", title: "Thread one", repositoryId: "repo-1" }];
    const older = [
      { id: "old-user", role: "user", content: "older question", status: "completed" },
      { id: "old-a", role: "assistant", content: "older answer", status: "completed" },
    ];
    routes["/api/conversations"] = async () => repo1Convs;
    let messageLoads = 0;
    routes["/api/conversations/convo-1/messages"] = async () => {
      messageLoads++;
      // The thread was still loading when the user sent; the reload then returns older history
      // whose ids are all unfamiliar. That must not be mistaken for this turn having been saved.
      return messageLoads === 1 ? [] : older;
    };

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown, init?: RequestInit) => {
        const path = String(url).split("?")[0];
        if (path === "/api/chat") throw new Error("connection dropped before headers");
        const route = routes[path];
        if (!route) throw new Error(`unrouted fetch: ${url}`);
        void init;
        return { ok: true, json: async () => route() } as unknown as Response;
      }),
    );

    await mount();
    await act(async () => {
      shellProps.onSelectRepo(REPO_ONE);
    });
    await act(async () => {
      shellProps.onSelectConversation(repo1Convs[0]);
    });
    await act(async () => {
      shellProps.onMessageChange("the question");
    });
    await act(async () => {
      await shellProps.onSendMessage({ preventDefault: () => {} });
    });

    expect(shellProps.messages.map((m) => m.id)).toContain("old-user");
    const tail = shellProps.messages.slice(-2);
    expect(tail[0]).toMatchObject({ role: "user", content: "the question" });
    expect(tail[1]).toMatchObject({ role: "assistant", status: "failed" });
  });

  it("keeps reading a saved streaming turn until it settles", async () => {
    stubCommonRoutes();
    const repo1Convs = [{ id: "convo-1", title: "Thread one", repositoryId: "repo-1" }];
    const streaming = [
      { id: "srv-user-1", role: "user", content: "the question", status: "completed" },
      { id: "srv-a-1", role: "assistant", content: "", status: "streaming" },
    ];
    const completed = [
      { id: "srv-user-1", role: "user", content: "the question", status: "completed" },
      { id: "srv-a-1", role: "assistant", content: "answer", status: "completed" },
    ];
    routes["/api/conversations"] = async () => repo1Convs;
    let messageLoads = 0;
    routes["/api/conversations/convo-1/messages"] = async () => {
      messageLoads++;
      if (messageLoads === 1) return [];
      return messageLoads === 2 ? streaming : completed;
    };

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown, init?: RequestInit) => {
        const path = String(url).split("?")[0];
        if (path === "/api/chat") throw new Error("connection dropped before headers");
        const route = routes[path];
        if (!route) throw new Error(`unrouted fetch: ${url}`);
        void init;
        return { ok: true, json: async () => route() } as unknown as Response;
      }),
    );

    await mount();
    await act(async () => {
      shellProps.onSelectRepo(REPO_ONE);
    });
    await act(async () => {
      shellProps.onSelectConversation(repo1Convs[0]);
    });
    await act(async () => {
      shellProps.onMessageChange("the question");
    });

    vi.useFakeTimers();
    try {
      let sending: Promise<void> | undefined;
      await act(async () => {
        sending = shellProps.onSendMessage({ preventDefault: () => {} });
        // Let the send reject and read the still-streaming saved turn.
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(shellProps.messages.at(-1)).toMatchObject({ id: "srv-a-1", status: "streaming" });
      // Recovery reads are background: the visible thread never flips to its loading spinner.
      expect(shellProps.messagesLoading).toBe(false);

      // The reconcile loop polls until the server finishes, then stops.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3000);
        await sending;
      });
      expect(shellProps.messages.at(-1)).toMatchObject({ id: "srv-a-1", status: "completed" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps tracking the saved turn when its question is edited during recovery", async () => {
    stubCommonRoutes();
    const repo1Convs = [{ id: "convo-1", title: "Thread one", repositoryId: "repo-1" }];
    const streaming = [
      { id: "srv-user-1", role: "user", content: "the question", status: "completed" },
      { id: "srv-a-1", role: "assistant", content: "", status: "streaming" },
    ];
    const edited = [
      { id: "srv-user-1", role: "user", content: "the edited question", status: "completed" },
      { id: "srv-a-1", role: "assistant", content: "answer", status: "completed" },
    ];
    routes["/api/conversations"] = async () => repo1Convs;
    let messageLoads = 0;
    routes["/api/conversations/convo-1/messages"] = async () => {
      messageLoads++;
      if (messageLoads === 1) return [];
      return messageLoads === 2 ? streaming : edited;
    };

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown, init?: RequestInit) => {
        const path = String(url).split("?")[0];
        if (path === "/api/chat") throw new Error("connection dropped before headers");
        if (init?.method === "PATCH") {
          return { ok: true, status: 200, json: async () => ({}) } as unknown as Response;
        }
        const route = routes[path];
        if (!route) throw new Error(`unrouted fetch: ${url}`);
        return { ok: true, json: async () => route() } as unknown as Response;
      }),
    );

    await mount();
    await act(async () => {
      shellProps.onSelectRepo(REPO_ONE);
    });
    await act(async () => {
      shellProps.onSelectConversation(repo1Convs[0]);
    });
    await act(async () => {
      shellProps.onMessageChange("the question");
    });

    vi.useFakeTimers();
    try {
      let sending: Promise<void> | undefined;
      await act(async () => {
        sending = shellProps.onSendMessage({ preventDefault: () => {} });
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(shellProps.messages.map((m) => m.id)).toEqual(["srv-user-1", "srv-a-1"]);

      // The saved question is edited while the recovery poll is waiting.
      await act(async () => {
        void shellProps.onEditMessage?.("the edited question", "srv-user-1");
      });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(3000);
        await sending;
      });

      // The id-tracked turn must not be re-matched by its old text and duplicated.
      expect(shellProps.messages.map((m) => m.id)).toEqual(["srv-user-1", "srv-a-1"]);
      expect(shellProps.messages[0].content).toBe("the edited question");
      expect(shellProps.messages.at(-1)).toMatchObject({ id: "srv-a-1", status: "completed" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not restore a failed send into a thread the user switched to", async () => {
    stubCommonRoutes();
    const convs = [
      { id: "convo-1", title: "One", repositoryId: "repo-1" },
      { id: "convo-2", title: "Two", repositoryId: "repo-1" },
    ];
    // An unrelated older streaming answer: it must not be polled as this turn, and a stale
    // reconcile result must never be appended to the thread the user moved to.
    const streaming = [
      { id: "old-user", role: "user", content: "another question", status: "completed" },
      { id: "old-a", role: "assistant", content: "", status: "streaming" },
    ];
    routes["/api/conversations"] = async () => convs;
    let convoOneLoads = 0;
    routes["/api/conversations/convo-1/messages"] = async () => {
      convoOneLoads++;
      return convoOneLoads === 1 ? [] : streaming;
    };
    routes["/api/conversations/convo-2/messages"] = async () => [];

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown, init?: RequestInit) => {
        const path = String(url).split("?")[0];
        if (path === "/api/chat") throw new Error("connection dropped before headers");
        const route = routes[path];
        if (!route) throw new Error(`unrouted fetch: ${url}`);
        void init;
        return { ok: true, json: async () => route() } as unknown as Response;
      }),
    );

    await mount();
    await act(async () => {
      shellProps.onSelectRepo(REPO_ONE);
    });
    await act(async () => {
      shellProps.onSelectConversation(convs[0]);
    });
    await act(async () => {
      shellProps.onMessageChange("my question");
    });

    vi.useFakeTimers();
    try {
      let sending: Promise<void> | undefined;
      await act(async () => {
        sending = shellProps.onSendMessage({ preventDefault: () => {} });
        // The first reconcile read finds this turn still streaming and starts the poll delay.
        await vi.advanceTimersByTimeAsync(0);
      });

      // The user leaves the thread while the poll is pending.
      await act(async () => {
        shellProps.onSelectConversation(convs[1]);
      });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(3000);
        await sending;
      });

      // The stale recovery must not append the old question or its Retry button to thread two.
      expect(shellProps.messages).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});