// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createRoot } from "react-dom/client";
import { act } from "react";
import { ModelSelector } from "../ModelSelector";
import { resolveSelectedModel, useNvidiaModels } from "../../../workspace/hooks/useNvidiaModels";
import type { NvidiaModelOption } from "../types";

const models: NvidiaModelOption[] = [
  { id: "meta/llama-3.3-70b", latencyMs: 1420 },
  { id: "nvidia/nemotron-3-super", latencyMs: 310 },
  { id: "openai/gpt-oss-120b", latencyMs: 890 },
];

let container: HTMLDivElement | null = null;
let root: ReturnType<typeof createRoot> | null = null;

function mockModelsResponse(payload: unknown) {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({ ok: true, json: async () => payload }),
  );
}

function mount(node: React.ReactElement) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  return act(async () => {
    root?.render(node);
  });
}

/** The catalog load lives in the hook; the effective model is derived, not pushed. */
function NvidiaProbe() {
  const catalog = useNvidiaModels();
  return <span>{catalog ? catalog.length : "loading"}</span>;
}

async function mountSelector(props: React.ComponentProps<typeof ModelSelector>) {
  await mount(<ModelSelector {...props} />);
  // The catalog is owned by the page; the selector only renders what it is handed.
  return container;
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn());
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  container = null;
  root = null;
  vi.unstubAllGlobals();
});

describe("model picker default", () => {
  it("selects the model with the lowest latency", () => {
    expect(resolveSelectedModel("default", false, models)).toBe("nvidia/nemotron-3-super");
  });

  it("keeps the configured default LLM when no model reports a latency", () => {
    const noLatency = [{ id: "meta/llama-3.3-70b", latencyMs: null }];
    expect(resolveSelectedModel("default", false, noLatency)).toBe("default");
  });

  it("ignores models without a latency when picking the fastest", () => {
    const mixed = [{ id: "vendor/unknown", latencyMs: null }, ...models];
    expect(resolveSelectedModel("default", false, mixed)).toBe("nvidia/nemotron-3-super");
  });

  it("never overrides a manual pick", () => {
    expect(resolveSelectedModel("default", true, models)).toBe("default");
    expect(resolveSelectedModel("openai/gpt-oss-120b", false, models)).toBe("openai/gpt-oss-120b");
  });

  it("keeps the default while the catalog is still loading", () => {
    expect(resolveSelectedModel("default", false, undefined)).toBe("default");
  });

  it("loads the catalog exactly once from the hook", async () => {
    mockModelsResponse({ models });
    await mount(<NvidiaProbe />);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(container?.textContent).toBe(String(models.length));
  });

  it("does not refetch the catalog when a model is picked", async () => {
    const onSelectModel = vi.fn();
    await mountSelector({ selectedModel: "default", onSelectModel, models });
    expect(fetch).not.toHaveBeenCalled();

    await mountSelector({
      selectedModel: "nvidia/nemotron-3-super",
      onSelectModel,
      manuallyPicked: true,
      models,
    });

    expect(fetch).not.toHaveBeenCalled();
  });
});
