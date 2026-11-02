"use client";

import { cn } from "@/lib/cn";

export type DropPosition = "top" | "bottom";

/** Moves `sourceId` to `targetId`'s top or bottom edge, returning a new array. */
export function moveItem<T extends { id: string }>(
  list: T[],
  sourceId: string,
  targetId: string,
  position: DropPosition,
): T[] {
  const sourceIndex = list.findIndex((item) => item.id === sourceId);
  if (sourceIndex === -1) return list;
  const rest = list.filter((_, index) => index !== sourceIndex);
  const targetIndex = rest.findIndex((item) => item.id === targetId);
  if (targetIndex === -1) return list;
  const at = position === "top" ? targetIndex : targetIndex + 1;
  return [...rest.slice(0, at), list[sourceIndex], ...rest.slice(at)];
}

export function DropIndicator({ position }: { position: DropPosition }) {
  return (
    <span
      aria-hidden
      className={cn(
        "pointer-events-none absolute inset-x-1.5 h-0.5 rounded-full bg-accent",
        position === "top" ? "-top-px" : "-bottom-px",
      )}
    />
  );
}
