"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  GripVertical,
  Loader2,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { ConfirmDialog } from "./ConfirmDialog";
import { DropIndicator } from "./DropIndicator";
import { useReorderList } from "./dragReorder";
import type { ConversationThread, ReorderConversationsHandler } from "./types";

export interface ConversationListProps {
  conversations: ConversationThread[];
  selectedConversation: ConversationThread | null;
  isLoading?: boolean;
  error?: string | null;
  onSelectConversation: (conv: ConversationThread) => void;
  onCreateConversation: () => void | Promise<void>;
  /** Shared pending-create lock; keeps "New" disabled while any create is still in flight. */
  creatingConversation?: boolean;
  onRenameConversation?: (id: string, newTitle: string) => Promise<void>;
  onDeleteConversation?: (id: string) => Promise<void>;
  onReorderConversations?: ReorderConversationsHandler;
}

type ReorderHandleProps = ReturnType<typeof useReorderList<ConversationThread>>["handleProps"];

function ChatSearchField({
  value,
  onChange,
  onClear,
}: {
  value: string;
  onChange: (value: string) => void;
  onClear: () => void;
}) {
  return (
    <div className="relative mt-2 px-2">
      <Search
        className="pointer-events-none absolute top-1/2 left-4 size-3 -translate-y-1/2 text-ink-4"
        aria-hidden
      />
      <input
        type="text"
        placeholder="Search chats..."
        aria-label="Search chats"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded-[8px] border border-line bg-surface py-1.5 pr-7 pl-7 text-xs text-ink transition-colors duration-150 placeholder:text-ink-4 focus:border-accent focus:outline-none focus:ring-0 focus-visible:outline-none focus-visible:ring-0"
      />
      {value && (
        <button
          type="button"
          onClick={onClear}
          aria-label="Clear chat search"
          className="absolute top-1/2 right-3 -translate-y-1/2 cursor-pointer rounded-[4px] p-0.5 text-ink-4 transition-colors duration-150 hover:text-ink"
        >
          <X className="size-3" aria-hidden />
        </button>
      )}
    </div>
  );
}

function RenameThreadForm({
  title,
  disabled,
  onTitleChange,
  onSave,
  onCancel,
}: {
  title: string;
  disabled: boolean;
  onTitleChange: (value: string) => void;
  onSave: (e: React.FormEvent) => void;
  onCancel: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  // Focus on mount. A declarative `autoFocus` prop is flagged for moving focus
  // on load; this form only exists once the user chose "rename", so focusing its
  // only field is the expected behavior.
  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  return (
    <form
      onSubmit={onSave}
      className="flex items-center gap-1 rounded-control border border-line bg-surface px-2 py-1.5"
    >
      <input
        ref={inputRef}
        type="text"
        value={title}
        onChange={(e) => onTitleChange(e.target.value)}
        maxLength={100}
        disabled={disabled}
        onKeyDown={(e) => {
          if (e.key === "Escape") onCancel();
        }}
        aria-label="Thread title"
        className="flex-1 rounded-[4px] border border-line bg-surface-2 px-2 py-1 text-xs text-ink focus:border-accent focus:outline-none disabled:opacity-60"
      />
      <button
        type="submit"
        disabled={disabled || !title.trim()}
        aria-label="Save title"
        title="Save title"
        className="cursor-pointer rounded-[4px] p-1 text-accent-ink transition-colors duration-150 hover:bg-surface-3 disabled:opacity-50"
      >
        <Check className="size-3.5" aria-hidden />
      </button>
      <button
        type="button"
        onClick={onCancel}
        disabled={disabled}
        aria-label="Cancel rename"
        title="Cancel"
        className="cursor-pointer rounded-[4px] p-1 text-ink-4 transition-colors duration-150 hover:bg-surface-3 hover:text-ink disabled:opacity-50"
      >
        <X className="size-3.5" aria-hidden />
      </button>
    </form>
  );
}

function ConversationRow({
  conv,
  isSelected,
  isDragging,
  dropPosition,
  canReorder,
  canRename,
  canDelete,
  handleProps,
  onSelect,
  onStartRename,
  onDelete,
}: {
  conv: ConversationThread;
  isSelected: boolean;
  isDragging: boolean;
  dropPosition: "top" | "bottom" | null;
  canReorder: boolean;
  canRename: boolean;
  canDelete: boolean;
  handleProps: ReorderHandleProps;
  onSelect: (conv: ConversationThread) => void;
  onStartRename: (conv: ConversationThread) => void;
  onDelete: (conv: ConversationThread) => void;
}) {
  return (
    <div
      data-reorder-id={conv.id}
      className={cn(
        "group relative flex cursor-pointer items-center justify-between gap-1 rounded-control border border-transparent px-2 py-1.5 transition-[background-color,color,border-color,transform] duration-150 ease-out active:scale-[0.99] active:duration-75",
        isSelected
          ? "bg-rail-active font-semibold text-rail-active-ink"
          : "text-ink-3 hover:bg-rail-hover hover:text-ink",
        isDragging && "bg-rail-hover opacity-40",
      )}
    >
      {dropPosition === "top" && <DropIndicator position="top" />}
      {dropPosition === "bottom" && <DropIndicator position="bottom" />}

      <div className="flex min-w-0 items-center gap-1.5">
        {canReorder && (
          <button
            type="button"
            {...handleProps(conv.id)}
            aria-label={`Reorder ${conv.title}. Press the up or down arrow key to move it.`}
            title="Drag to reorder"
            onClick={(event) => event.stopPropagation()}
            className="relative z-10 shrink-0 cursor-grab touch-none rounded-[4px] p-0.5 text-ink-4 opacity-60 transition-opacity duration-150 select-none group-hover:opacity-100 hover:bg-surface-2 hover:text-ink-2 focus-visible:opacity-100 active:cursor-grabbing"
          >
            <GripVertical className="size-3" aria-hidden />
          </button>
        )}
        <button
          type="button"
          onClick={() => onSelect(conv)}
          aria-current={isSelected || undefined}
          className="min-w-0 cursor-pointer truncate text-left text-[13px] tracking-[-0.02em] after:absolute after:inset-0"
        >
          {conv.title}
        </button>
      </div>

      <div className="relative z-10 flex shrink-0 items-center gap-0.5 transition-opacity duration-150 focus-within:opacity-100 sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100">
        {canRename && (
          <button
            type="button"
            onClick={() => onStartRename(conv)}
            title="Rename conversation"
            aria-label={`Rename ${conv.title}`}
            className="cursor-pointer rounded-[4px] p-0.5 text-ink-4 transition-colors duration-150 hover:bg-surface-2 hover:text-ink"
          >
            <Pencil className="size-3" aria-hidden />
          </button>
        )}
        {canDelete && (
          <button
            type="button"
            onClick={() => onDelete(conv)}
            title="Delete conversation"
            aria-label={`Delete ${conv.title}`}
            className="cursor-pointer rounded-[4px] p-0.5 text-ink-4 transition-colors duration-150 hover:bg-surface-2 hover:text-danger"
          >
            <Trash2 className="size-3" aria-hidden />
          </button>
        )}
      </div>
    </div>
  );
}

export function ConversationList({
  conversations,
  selectedConversation,
  isLoading,
  error,
  onSelectConversation,
  onCreateConversation,
  creatingConversation = false,
  onRenameConversation,
  onDeleteConversation,
  onReorderConversations,
}: ConversationListProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");
  const [actionLoading, setActionLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [actionError, setActionError] = useState("");

  const repositoryId = conversations[0]?.repositoryId ?? "";
  const canReorder = Boolean(onReorderConversations) && repositoryId !== "";

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredConversations = normalizedQuery
    ? conversations.filter((conv) => conv.title.toLowerCase().includes(normalizedQuery))
    : conversations;

  const { draggedId, dropTarget, announcement, handleProps } = useReorderList({
    items: filteredConversations,
    enabled: canReorder,
    onReorder: (ids) => {
      if (!onReorderConversations || repositoryId === "") return;
      onReorderConversations(repositoryId, ids);
    },
    label: (conv) => conv.title,
  });

  const handleCreate = async () => {
    if (creating) return;
    setCreating(true);
    setActionError("");
    try {
      await onCreateConversation();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not start a new chat.");
    } finally {
      setCreating(false);
    }
  };

  const startRename = (conv: ConversationThread) => {
    setEditingId(conv.id);
    setEditingTitle(conv.title);
  };

  const handleSaveRename = async (id: string, e?: React.FormEvent) => {
    e?.preventDefault();
    if (!editingTitle.trim() || !onRenameConversation) {
      setEditingId(null);
      return;
    }
    setActionLoading(true);
    try {
      await onRenameConversation(id, editingTitle.trim());
      setEditingId(null);
    } catch (err) {
      console.error("Failed to rename conversation:", err);
    } finally {
      setActionLoading(false);
    }
  };

  const handleDelete = async () => {
    if (!pendingDeleteId || !onDeleteConversation) return;
    setDeleting(true);
    setActionError("");
    try {
      await onDeleteConversation(pendingDeleteId);
      setPendingDeleteId(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not delete this chat.");
    } finally {
      setDeleting(false);
    }
  };

  const pendingDeleteTitle = conversations.find((c) => c.id === pendingDeleteId)?.title;

  return (
    <div className="mt-4">
      <div className="flex items-center justify-between px-2">
        <h3 className="text-[11px] font-semibold tracking-wider text-ink-4 uppercase">Chats</h3>
        <button
          type="button"
          onClick={handleCreate}
          disabled={creating || creatingConversation}
          className="flex cursor-pointer items-center gap-0.5 rounded-control px-1.5 py-0.5 text-[11px] font-semibold text-accent-ink transition-colors duration-150 hover:bg-rail-hover disabled:opacity-60"
          title="Start new conversation"
        >
          {creating || creatingConversation ? (
            <Loader2 className="size-3 animate-spin" aria-hidden />
          ) : (
            <Plus className="size-3" aria-hidden />
          )}
          New
        </button>
      </div>

      {actionError && (
        <div className="mx-2 mt-2 flex items-start gap-1.5 rounded-control border border-danger-soft bg-danger-soft px-2 py-1.5 text-[11px] text-danger">
          <AlertCircle className="mt-px size-3 shrink-0" aria-hidden />
          <span>{actionError}</span>
        </div>
      )}

      {conversations.length > 0 && (
        <ChatSearchField
          value={searchQuery}
          onChange={setSearchQuery}
          onClear={() => setSearchQuery("")}
        />
      )}

      <div className="mt-2 space-y-0.5">
        <p className="sr-only" role="status">
          {announcement}
        </p>
        {error && conversations.length > 0 && (
          <div className="mx-2 mb-1 flex items-start gap-1.5 rounded-[4px] border border-danger-soft bg-danger-soft px-2 py-1.5 text-[11px] text-danger">
            <AlertCircle className="mt-px size-3 shrink-0" aria-hidden />
            <span>{error}</span>
          </div>
        )}

        {isLoading && conversations.length === 0 ? (
          <div className="py-3 text-center">
            <Loader2 className="mx-auto size-4 animate-spin text-ink-4" aria-hidden />
          </div>
        ) : error && conversations.length === 0 ? (
          <div className="flex items-center justify-center gap-1 p-2 text-center text-xs text-danger">
            <AlertCircle className="size-3 shrink-0" aria-hidden />
            <span>{error}</span>
          </div>
        ) : conversations.length === 0 ? (
          <p className="px-2 py-2 text-xs text-ink-4">No active threads.</p>
        ) : filteredConversations.length === 0 ? (
          <p className="px-2 py-3 text-center text-xs text-ink-4">
            No chats match &quot;{searchQuery}&quot;
          </p>
        ) : (
          filteredConversations.map((conv) => {
            if (editingId === conv.id) {
              return (
                <RenameThreadForm
                  key={conv.id}
                  title={editingTitle}
                  disabled={actionLoading}
                  onTitleChange={setEditingTitle}
                  onSave={(e) => handleSaveRename(conv.id, e)}
                  onCancel={() => setEditingId(null)}
                />
              );
            }

            const isSelected = selectedConversation?.id === conv.id;
            return (
              <ConversationRow
                key={conv.id}
                conv={conv}
                isSelected={isSelected}
                isDragging={draggedId === conv.id}
                dropPosition={dropTarget?.id === conv.id ? dropTarget.position : null}
                canReorder={canReorder}
                canRename={Boolean(onRenameConversation)}
                canDelete={Boolean(onDeleteConversation)}
                handleProps={handleProps}
                onSelect={onSelectConversation}
                onStartRename={startRename}
                onDelete={(target) => {
                  setActionError("");
                  setPendingDeleteId(target.id);
                }}
              />
            );
          })
        )}
      </div>

      <ConfirmDialog
        isOpen={pendingDeleteId !== null}
        title="Delete chat thread?"
        message={`"${pendingDeleteTitle ?? "This thread"}" and all of its messages will be permanently removed. This cannot be undone.`}
        pending={deleting}
        onConfirm={handleDelete}
        onCancel={() => setPendingDeleteId(null)}
      />
    </div>
  );
}
