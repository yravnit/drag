"use client";

import { X } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import { cn } from "@/lib/cn";
import { IconButton } from "./IconButton";

export interface DrawerProps {
  open: boolean;
  onClose: () => void;
  title: string;
  /** Counts into the header, e.g. the citation total. */
  badge?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  className?: string;
}

export function Drawer({ open, onClose, title, badge, children, footer, className }: DrawerProps) {
  // Above lg the panel is docked into the page, so telling assistive tech the rest of
  // the page is modal-only content would be a lie. Below lg it is a real modal with a backdrop.
  const [docked, setDocked] = useState(false);

  useEffect(() => {
    const query = window.matchMedia("(min-width: 1024px)");
    const sync = () => setDocked(query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);

  // Latest onClose without re-subscribing the listener on every parent render.
  const handleClose = useEffectEvent(onClose);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") handleClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open]);

  if (!open) return null;

  return (
    <>
      <div
        onClick={onClose}
        className="fixed inset-0 z-30 bg-black/40 animate-fade-in lg:hidden"
        aria-hidden
      />
      <aside
        role={docked ? undefined : "dialog"}
        aria-modal={docked ? undefined : true}
        aria-label={title}
        className={cn(
          "fixed inset-y-0 right-0 z-40 flex w-full max-w-[min(380px,90vw)] flex-col",
          "animate-slide-in-right border-l border-chat-line bg-chat shadow-[6px_0_30px_rgba(0,0,0,0.25)]",
          "lg:static lg:z-auto lg:max-w-none lg:animate-none lg:shadow-none",
          className,
        )}
      >
        <header className="flex items-center justify-between gap-3 border-b border-chat-line px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <h2 className="text-[13px] font-semibold text-chat-ink">{title}</h2>
            {badge}
          </div>
          <IconButton onClick={onClose} aria-label="Close panel">
            <X className="size-4" aria-hidden />
          </IconButton>
        </header>

        <div className="scroll-thin flex-1 overflow-y-auto">{children}</div>

        {footer ? <footer className="border-t border-chat-line px-4 py-3">{footer}</footer> : null}
      </aside>
    </>
  );
}