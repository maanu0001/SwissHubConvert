"use client";
import { useState } from "react";
import type { DragEndEvent, DragMoveEvent, DragOverEvent, DragStartEvent } from "@dnd-kit/core";
import type { SortingStrategy } from "@dnd-kit/sortable";

export type DropSide = "before" | "after";

/** Items stay in place while dragging; an insertion line shows where the item will land. */
export const staticStrategy: SortingStrategy = () => null;

/**
 * Drag-and-drop with an insertion marker instead of live reshuffling. The side (before/after)
 * follows the dragged item's centre relative to the item below it: left/right half in grids
 * ("x"), upper/lower half in lists ("y"). `finish` returns the insertion index (0…n) in the
 * current list, or null when nothing changes.
 */
export function useInsertDrag(ids: string[], axis: "x" | "y", moving?: (activeId: string) => Set<string>) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ id: string; side: DropSide } | null>(null);

  const group = (id: string) => moving?.(id) ?? new Set([id]);

  const compute = (e: DragMoveEvent | DragOverEvent) => {
    const over = e.over;
    const r = e.active.rect.current.translated;
    if (!over || !r) return setDrop(null);
    const g = group(String(e.active.id));
    if (g.has(String(over.id))) return setDrop(null);
    const c = axis === "x" ? r.left + r.width / 2 : r.top + r.height / 2;
    const o = over.rect;
    const oc = axis === "x" ? o.left + o.width / 2 : o.top + o.height / 2;
    const side: DropSide = c > oc ? "after" : "before";
    // hide the marker where dropping would not change anything
    const at = ids.indexOf(String(over.id)) + (side === "after" ? 1 : 0);
    if (g.size === 1) {
      const from = ids.indexOf(String(e.active.id));
      if (at === from || at === from + 1) return setDrop(null);
    }
    setDrop((d) => (d && d.id === over.id && d.side === side ? d : { id: String(over.id), side }));
  };

  const reset = () => {
    setActiveId(null);
    setDrop(null);
  };

  return {
    activeId,
    drop,
    /** Side of the marker on item `id`, if any. */
    markerFor: (id: string): DropSide | null => (drop && drop.id === id ? drop.side : null),
    handlers: {
      onDragStart: (e: DragStartEvent) => setActiveId(String(e.active.id)),
      onDragMove: compute,
      onDragOver: compute,
      onDragCancel: reset,
    },
    /** Call from onDragEnd. Returns the insertion index or null. */
    finish: (e: DragEndEvent): number | null => {
      const d = drop;
      reset();
      // keyboard dragging has no pointer position: fall back to the item that was hovered
      if (!d) {
        if (!e.over || e.active.id === e.over.id) return null;
        const from = ids.indexOf(String(e.active.id));
        const to = ids.indexOf(String(e.over.id));
        return to > from ? to + 1 : to;
      }
      return ids.indexOf(d.id) + (d.side === "after" ? 1 : 0);
    },
  };
}

/** Moves the items in `move` (keeping their order) to insertion index `at` of `list`. */
export function moveToIndex<T>(list: T[], key: (t: T) => string, move: Set<string>, at: number): T[] {
  const before = list.slice(0, at).filter((t) => !move.has(key(t)));
  const after = list.slice(at).filter((t) => !move.has(key(t)));
  const moved = list.filter((t) => move.has(key(t)));
  return [...before, ...moved, ...after];
}

/** Props for the insertion line, placed in the gap next to an item (the item must be `relative`). */
export function markerProps(side: DropSide, axis: "x" | "y", gapPx = 12): { className: string; style: React.CSSProperties; "aria-hidden": true } {
  const off = -(gapPx / 2 + 2);
  const className = `insert-marker pointer-events-none absolute z-20 rounded-full bg-accent-bright shadow-[0_0_14px_var(--accent-bright)] ${axis === "x" ? "top-1 bottom-1 w-1" : "left-1 right-1 h-1"}`;
  const style: React.CSSProperties = axis === "x" ? (side === "before" ? { left: off } : { right: off }) : side === "before" ? { top: off } : { bottom: off };
  return { className, style, "aria-hidden": true };
}
