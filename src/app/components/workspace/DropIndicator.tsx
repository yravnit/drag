"use client";

import { cn } from "@/lib/cn";
import type { DropPosition } from "./dragReorder";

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
