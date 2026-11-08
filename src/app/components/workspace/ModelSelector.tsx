"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Cpu, Zap } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from "@ui-sdk/react/select";
import { cn } from "@/lib/cn";
import type { NvidiaModelOption } from "./types";

interface ModelSelectorProps {
  selectedModel: string;
  onSelectModel: (modelId: string) => void;
  defaultModelName?: string;
  dropdownPlacement?: "up" | "down";
  manuallyPicked?: boolean;
  onManualPick?: () => void;
}

/** Picks the verified model with the lowest probe latency; null when no model reports one. */
function fastestModel(models: NvidiaModelOption[]): NvidiaModelOption | null {
  return models.reduce<NvidiaModelOption | null>((best, model) => {
    if (model.latencyMs === null) return best;
    if (!best || best.latencyMs === null || model.latencyMs < best.latencyMs) return model;
    return best;
  }, null);
}

function modelName(modelId: string): string {
  return modelId.includes("/") ? modelId.split("/")[1] : modelId;
}

export function ModelSelector({
  selectedModel,
  onSelectModel,
  defaultModelName = "Default LLM",
  dropdownPlacement = "down",
  manuallyPicked: manuallyPickedProp,
  onManualPick,
}: ModelSelectorProps) {
  const [nvidiaModels, setNvidiaModels] = useState<NvidiaModelOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [internalManuallyPicked, setInternalManuallyPicked] = useState(false);
  const isManuallyPicked =
    manuallyPickedProp !== undefined ? manuallyPickedProp : internalManuallyPicked;
  const onSelectModelRef = useRef(onSelectModel);

  useEffect(() => {
    onSelectModelRef.current = onSelectModel;
  }, [onSelectModel]);

  // Fetch once. The old deps included the picked model, so every selection refetched the
  // whole catalog just to re-check a default that only matters before the first pick.
  useEffect(() => {
    let isMounted = true;
    setLoading(true);

    fetch("/api/nvidia-models")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!isMounted) return;
        if (data?.models && Array.isArray(data.models)) {
          setNvidiaModels(data.models as NvidiaModelOption[]);
        }
      })
      .catch((err) => {
        console.error("Failed to fetch NVIDIA models:", err);
      })
      .finally(() => {
        if (isMounted) setLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, []);

  useEffect(() => {
    const fastest = fastestModel(nvidiaModels);
    // The default model is the fastest verified one. A manual pick always wins,
    // and with no latency reported the configured default LLM stays selected.
    if (fastest && !isManuallyPicked && selectedModel === "default") {
      onSelectModelRef.current(fastest.id);
    }
  }, [nvidiaModels, isManuallyPicked, selectedModel]);

  const isDefault = selectedModel === "default" || !selectedModel;
  const displayLabel = isDefault ? defaultModelName : modelName(selectedModel);

  // Typeahead and the trigger label read this list, so it must match what the
  // panel renders.
  const items = useMemo(
    () => [
      { value: "default", label: defaultModelName },
      ...nvidiaModels.map((model) => ({
        value: model.id,
        label: modelName(model.id),
      })),
    ],
    [defaultModelName, nvidiaModels],
  );

  const handleSelect = (modelId: string) => {
    setInternalManuallyPicked(true);
    onManualPick?.();
    onSelectModel(modelId);
  };

  const optionClass = (isSelected: boolean) =>
    cn(
      "flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-1.5 text-left transition-colors duration-150",
      isSelected
        ? "bg-accent-soft text-accent-ink data-highlighted:bg-accent-soft"
        : "text-ink-2 hover:bg-surface-3 data-highlighted:bg-surface-3",
    );

  return (
    <div className="relative inline-block text-left">
      <Select
        value={selectedModel || "default"}
        onValueChange={(value) => handleSelect(String(value))}
        items={items}
      >
        <SelectTrigger
          aria-label="Select AI Chat Model"
          title="Select AI Chat Model"
          className="inline-flex h-8 max-w-[140px] items-center gap-1.5 rounded-control border border-line bg-surface px-2.5 text-xs font-medium text-ink-2 transition-[border-color,color,transform] duration-150 ease-out hover:border-line-2 hover:text-ink active:scale-[0.985] active:duration-75 sm:max-w-[200px]"
        >
          <Cpu className="size-3.5 shrink-0 text-accent-ink" aria-hidden />
          <span className="min-w-0 truncate">{displayLabel}</span>
          <ChevronDown className="size-3 shrink-0 text-ink-4" aria-hidden />
        </SelectTrigger>

        <SelectContent
          side={dropdownPlacement === "up" ? "top" : "bottom"}
          align="start"
          sideOffset={6}
          className="w-72 max-w-[calc(100vw-2rem)] overflow-hidden rounded-card border border-line bg-page-2 px-0 py-1.5 text-xs shadow-pop"
        >
          <div
            role="presentation"
            className="px-3 py-1 text-[10px] font-bold tracking-wider text-ink-4 uppercase"
          >
            Default Provider
          </div>
          <SelectItem value="default" label={defaultModelName} className={optionClass(isDefault)}>
            <span className="min-w-0 truncate">
              <span className="block truncate">{defaultModelName}</span>
              <span className="block truncate font-mono text-[10px] text-ink-4">
                Configured default LLM
              </span>
            </span>
            {isDefault && <Check className="size-3.5 shrink-0 text-accent-ink" aria-hidden />}
          </SelectItem>

          <div className="mt-1 border-t border-line pt-1">
            <div
              role="presentation"
              className="flex items-center justify-between px-3 py-1 text-[10px] font-bold tracking-wider text-ink-4 uppercase"
            >
              <span>LLMs</span>
              {loading && <span className="text-[10px] normal-case">loading...</span>}
            </div>

            {nvidiaModels.length === 0 && !loading ? (
              <p className="px-3 py-2 text-[11px] text-ink-4">No models currently verified.</p>
            ) : (
              <div className="scroll-thin max-h-48 overflow-y-auto">
                {nvidiaModels.map((model) => {
                  const isSelected = selectedModel === model.id;

                  return (
                    <SelectItem
                      key={model.id}
                      value={model.id}
                      label={modelName(model.id)}
                      className={optionClass(isSelected)}
                    >
                      <span className="min-w-0 flex-1 pr-2">
                        <span className="block truncate">{modelName(model.id)}</span>
                        <span className="block truncate font-mono text-[10px] text-ink-4">
                          {model.id}
                        </span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1.5">
                        {model.latencyMs !== null && (
                          <span className="inline-flex items-center gap-0.5 rounded-chip border border-line bg-surface px-1.5 py-0.5 font-mono text-[10px] text-ink-3">
                            <Zap className="size-2.5 text-amber-500" aria-hidden />
                            {model.latencyMs}ms
                          </span>
                        )}
                        {isSelected && <Check className="size-3.5 text-accent-ink" aria-hidden />}
                      </span>
                    </SelectItem>
                  );
                })}
              </div>
            )}
          </div>
        </SelectContent>
      </Select>
    </div>
  );
}
