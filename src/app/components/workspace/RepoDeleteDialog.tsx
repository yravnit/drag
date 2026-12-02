"use client";

import { useEffect, useState } from "react";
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

  // A failed delete keeps its message up while the prompt stays open, but it must not follow the
  // user to a later confirmation: clear it whenever the prompt opens for a different repository or
  // closes.
  useEffect(() => {
    setError(null);
  }, [pendingDelete?.id]);

  // The header close button, backdrop and Escape all route through onCancel, so a slow DELETE
  // cannot be dismissed out from under its own request.
  const handleCancel = () => {
    if (!deleting) onCancel();
  };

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
      onCancel={handleCancel}
    />
  );
}
