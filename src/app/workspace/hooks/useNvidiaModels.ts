import { useEffect, useState } from "react";
import type { NvidiaModelOption } from "../../components/workspace/types";

/** Picks the verified model with the lowest probe latency; null when no model reports one. */
export function pickFastestModel(models: NvidiaModelOption[]): NvidiaModelOption | null {
  return models.reduce<NvidiaModelOption | null>((best, model) => {
    if (model.latencyMs === null) return best;
    if (!best || best.latencyMs === null || model.latencyMs < best.latencyMs) return model;
    return best;
  }, null);
}

/**
 * The model the chat actually uses. The fastest verified model stands in for `default` until the
 * user picks one explicitly; an explicit pick (including picking "default" itself) always wins.
 * Derived rather than pushed into page state, so the catalog load costs no extra render.
 */
export function resolveSelectedModel(
  selectedModel: string,
  manuallyPicked: boolean,
  models: NvidiaModelOption[] | undefined,
): string {
  if (manuallyPicked || selectedModel !== "default") return selectedModel;
  // With no latency reported the configured default LLM stays selected.
  return pickFastestModel(models ?? [])?.id ?? selectedModel;
}

/**
 * Loads the verified NVIDIA catalog once. `models` stays undefined until the request settles,
 * which is what the selector renders as its loading state.
 */
export function useNvidiaModels() {
  const [models, setModels] = useState<NvidiaModelOption[] | undefined>(undefined);

  useEffect(() => {
    let isMounted = true;

    fetch("/api/nvidia-models")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!isMounted) return;
        setModels(
          data?.models && Array.isArray(data.models) ? (data.models as NvidiaModelOption[]) : [],
        );
      })
      .catch((err) => {
        console.error("Failed to fetch NVIDIA models:", err);
        if (isMounted) setModels([]);
      });

    return () => {
      isMounted = false;
    };
  }, []);

  return models;
}
