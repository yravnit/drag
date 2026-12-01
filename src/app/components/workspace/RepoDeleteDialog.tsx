"use client";

import { useState } from "react";
import { ConfirmDialog } from "./ConfirmDialog";

interface RepoDeleteDialogProps {
  /** Repository queued for deletion; null keeps the dialog closed. */
  pendingDelete: { id: string; label: string } | null;
  onDelete: (id: string) => Promise<void>;
  onCancel: () => void;
}

/** Confirmation for removing a repository, with its own submit state and error. */
export function RepoDeleteDialog({ pendingDelete, onDelete, onCancel }: RepoDeleteDialogProps) {
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleConfirm = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    setError(null);
    try {
      await onDelete(pendingDelete.id);
    } catch (err) {
      // The delete action throws on a non-OK response; show it instead of a silent spinner stop.
      setError(err instanceof Error ? err.message : "Could not remove this repository.");
    } finally {
      setDeleting(false);
    }
  };

  return (
    <ConfirmDialog
      isOpen={pendingDelete !== null}
      title="Remove repository?"
      message={`"${pendingDelete?.label ?? "This repository"}" will be removed from your workspace. The indexed chunks and its chat threads are deleted. Re-adding it later re-indexes from scratch.`}
      error={error}
      pending={pendingDelete !== null && deleting}
      onConfirm={handleConfirm}
      onCancel={onCancel}
    />
  );
}
