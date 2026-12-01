"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";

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

interface UseReorderListOptions<T extends { id: string }> {
  items: T[];
  enabled: boolean;
  onReorder: (ids: string[]) => void;
  label: (item: T) => string;
}

/**
 * Pointer drag reordering for a single-axis list, plus the arrow-key path.
 *
 * The whole row used to be `draggable` while the grip was `draggable={false}`, so
 * the only affordance that said "drag me" was the one thing that opted out, and
 * HTML5 drag events never fire on touch at all. Pointer events with capture work
 * for mouse, touch and pen, and the drag source is the dedicated grip so the
 * row's own buttons keep working.
 *
 * ponytail: no FLIP animation and no autoscroll while dragging; add them if long
 * lists inside a scroller need either.
 */
export function useReorderList<T extends { id: string }>({
  items,
  enabled,
  onReorder,
  label,
}: UseReorderListOptions<T>) {
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; position: DropPosition } | null>(
    null,
  );
  const [announcement, setAnnouncement] = useState("");
  const dragRef = useRef<{ id: string; pointerId: number } | null>(null);

  const end = useCallback(() => {
    dragRef.current = null;
    setDraggedId(null);
    setDropTarget(null);
  }, []);

  // Escape cancels a drag in progress. The list stays where it is because nothing
  // is moved in the DOM until the pointer is released.
  useEffect(() => {
    if (!draggedId) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") end();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [draggedId, end]);

  const announceMove = (ordered: T[], movedId: string) => {
    const item = ordered.find((candidate) => candidate.id === movedId);
    const position = ordered.findIndex((candidate) => candidate.id === movedId) + 1;
    if (item) setAnnouncement(`Moved ${label(item)} to position ${position} of ${ordered.length}.`);
  };

  const commitMove = (sourceId: string, targetId: string, position: DropPosition) => {
    const next = moveItem(items, sourceId, targetId, position);
    // A drop back into the same slot must not save or re-announce anything.
    if (next.every((item, index) => item.id === items[index].id)) return;
    onReorder(next.map((item) => item.id));
    announceMove(next, sourceId);
  };

  const handleProps = (id: string) => ({
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
      if (!enabled || event.button !== 0 || !event.isPrimary) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      dragRef.current = { id, pointerId: event.pointerId };
      setDraggedId(id);
      setDropTarget(null);
      setAnnouncement("");
    },
    onPointerMove: (event: ReactPointerEvent<HTMLElement>) => {
      const drag = dragRef.current;
      if (!drag || event.pointerId !== drag.pointerId) return;
      const row = document
        .elementFromPoint(event.clientX, event.clientY)
        ?.closest<HTMLElement>("[data-reorder-id]");
      const targetId = row?.dataset.reorderId;
      // A gap between rows keeps the last marker; the drag's own slot clears it.
      if (!targetId) return;
      if (targetId === drag.id) {
        setDropTarget(null);
        return;
      }
      const bounds = row.getBoundingClientRect();
      setDropTarget({
        id: targetId,
        position: event.clientY - bounds.top < bounds.height / 2 ? "top" : "bottom",
      });
    },
    onPointerUp: (event: ReactPointerEvent<HTMLElement>) => {
      const drag = dragRef.current;
      if (!drag || event.pointerId !== drag.pointerId) return;
      if (dropTarget && dropTarget.id !== drag.id) {
        commitMove(drag.id, dropTarget.id, dropTarget.position);
      }
      end();
    },
    onPointerCancel: end,
    onLostPointerCapture: end,
    onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => {
      if (event.key === "Escape" && dragRef.current) {
        end();
        return;
      }
      const offset = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
      if (!offset || !enabled) return;
      const index = items.findIndex((item) => item.id === id);
      const target = index + offset;
      if (index === -1 || target < 0 || target >= items.length) return;
      event.preventDefault();
      event.stopPropagation();
      const next = [...items];
      [next[index], next[target]] = [next[target], next[index]];
      onReorder(next.map((item) => item.id));
      announceMove(next, id);
    },
  });

  return { draggedId, dropTarget, announcement, handleProps };
}
