"use client";

import {
  Dialog,
  DialogBackdrop,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ui-sdk/react/dialog";
import { X } from "lucide-react";
import { cn } from "@/lib/cn";
import { IconButton } from "./IconButton";

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  className?: string;
}

/**
 * ui-sdk Dialog owns Escape, the outside press, the scroll lock and focus: it
 * traps Tab inside the panel and returns focus to the trigger on close. The
 * markup underneath is the same panel we had, so nothing moves on screen.
 */
export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  className,
}: ModalProps) {
  const hasCustomMaxWidth = className ? /\bmax-w-/.test(className) : false;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogBackdrop className="animate-fade-in bg-black/55 backdrop-blur-sm" />
      <DialogContent
        className={cn(
          "flex w-[calc(100%-2rem)] flex-col gap-0 overflow-hidden rounded-[16px] border border-line bg-page-2 p-0 text-ink [font-size:inherit] [line-height:inherit]",
          "animate-zoom-in",
          !hasCustomMaxWidth && "max-w-lg",
          "shadow-[0_24px_64px_rgba(0,0,0,0.4),inset_0_1px_0_rgba(255,255,255,0.06)]",
          className,
        )}
      >
        <header className="shrink-0 flex items-start justify-between gap-4 border-b border-line px-6 py-4">
          <div className="min-w-0">
            <DialogTitle className="font-display text-lg font-normal tracking-display text-ink">
              {title}
            </DialogTitle>
            {description ? (
              <DialogDescription className="mt-1 text-[13px] text-ink-3">
                {description}
              </DialogDescription>
            ) : null}
          </div>
          <IconButton onClick={onClose} aria-label="Close dialog">
            <X className="size-4" aria-hidden />
          </IconButton>
        </header>

        <div className="scroll-thin flex-1 min-h-0 overflow-y-auto px-6 py-5">{children}</div>

        {footer ? (
          <footer className="shrink-0 flex items-center justify-end gap-3 border-t border-line bg-chat-2 px-6 py-4">
            {footer}
          </footer>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
