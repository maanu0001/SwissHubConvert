"use client";
import { DndContext, KeyboardSensor, PointerSensor, TouchSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ArrowDown, ArrowUp, GripVertical } from "lucide-react";
import { useState } from "react";

/** Reorderable list: drag-and-drop (mouse, touch, keyboard via space + arrows) plus up/down buttons. */
export function SortableFiles({ items, onReorder, render }: { items: { key: string; label: string }[]; onReorder: (keys: string[]) => void; render: (key: string) => React.ReactNode }) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const [msg, setMsg] = useState("");
  const keys = items.map((i) => i.key);
  const move = (from: number, to: number) => {
    if (to < 0 || to >= keys.length) return;
    onReorder(arrayMove(keys, from, to));
    setMsg(`${items[from].label} an Position ${to + 1} verschoben.`);
  };
  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    move(keys.indexOf(String(e.active.id)), keys.indexOf(String(e.over.id)));
  };
  return (
    <>
      <p className="text-sm text-muted">Reihenfolge per Drag-and-drop oder mit den Pfeiltasten ändern.</p>
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd} accessibility={{ announcements: {
        onDragStart: ({ active }) => `${items.find((i) => i.key === active.id)?.label} aufgenommen.`,
        onDragOver: ({ over }) => (over ? `Über Position ${keys.indexOf(String(over.id)) + 1}.` : "Ausserhalb der Liste."),
        onDragEnd: ({ over }) => (over ? `Abgelegt an Position ${keys.indexOf(String(over.id)) + 1}.` : "Abgebrochen."),
        onDragCancel: () => "Verschieben abgebrochen.",
      }, screenReaderInstructions: { draggable: "Leertaste drücken zum Aufnehmen, Pfeiltasten zum Verschieben, Leertaste zum Ablegen, Escape zum Abbrechen." } }}>
        <SortableContext items={keys} strategy={verticalListSortingStrategy}>
          <ol className="space-y-2">
            {items.map((it, idx) => (
              <SortableRow key={it.key} id={it.key} index={idx} label={it.label} onUp={() => move(idx, idx - 1)} onDown={() => move(idx, idx + 1)} last={idx === items.length - 1}>
                {render(it.key)}
              </SortableRow>
            ))}
          </ol>
        </SortableContext>
      </DndContext>
      <div aria-live="polite" className="sr-only">
        {msg}
      </div>
    </>
  );
}

function SortableRow({ id, index, label, onUp, onDown, last, children }: { id: string; index: number; label: string; onUp: () => void; onDown: () => void; last: boolean; children: React.ReactNode }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`flex items-start gap-2 rounded-xl border border-line bg-surface p-3 ${isDragging ? "z-10 shadow-lg" : ""}`}
    >
      <button type="button" className="mt-1 cursor-grab touch-none rounded p-1 text-muted hover:bg-surface-2 active:cursor-grabbing" aria-label={`${label} verschieben (Position ${index + 1})`} {...attributes} {...listeners}>
        <GripVertical className="h-4 w-4" aria-hidden />
      </button>
      <span className="mt-1.5 w-6 shrink-0 text-center text-xs font-medium text-muted">{index + 1}</span>
      <div className="min-w-0 flex-1">{children}</div>
      <div className="flex flex-col">
        <button type="button" className="rounded p-1 text-muted hover:bg-surface-2 disabled:opacity-30" onClick={onUp} disabled={index === 0} aria-label={`${label} nach oben`}>
          <ArrowUp className="h-4 w-4" aria-hidden />
        </button>
        <button type="button" className="rounded p-1 text-muted hover:bg-surface-2 disabled:opacity-30" onClick={onDown} disabled={last} aria-label={`${label} nach unten`}>
          <ArrowDown className="h-4 w-4" aria-hidden />
        </button>
      </div>
    </li>
  );
}
