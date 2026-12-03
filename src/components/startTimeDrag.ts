import { createSignal } from "solid-js";
import { showToast } from "~/components/ui/toast";
import { useQxEventApi } from "~/api/qxeventApi";
import { errorMessage } from "~/lib/reactive";
import { canMoveStart, type RunRow } from "~/lib/runs";

/** Marks our drags, so a dragged text or file is never accepted. */
const DRAG_TYPE = "application/x-qxevent-run-start";

export type DropProps = {
  /** Highlights the element the drop would be done on. */
  readonly class: string;
  onDragOver: (e: DragEvent) => void;
  onDragLeave: (e: DragEvent) => void;
  onDrop: (e: DragEvent) => void;
};

type DropTarget = { runId: number } | { slot: number };

const isSameTarget = (a: DropTarget | undefined, b: DropTarget) =>
  a !== undefined && ("runId" in a ? "runId" in b && a.runId === b.runId : "slot" in b && a.slot === b.slot);

/**
 * Dragging of a run's start time by mouse. Dropped on another run, the start times of both are swapped,
 * dropped on a free start slot, the run gets its time.
 */
export function createStartTimeDrag(args: {
  eventId: () => number;
  runs: () => RunRow[];
  /** Free start slots of the class in msec since the stage start. */
  freeSlots: () => number[];
  enabled: () => boolean;
  /** Loads the runs again after a failed save, they may be changed partially. */
  reload: () => void;
}) {
  const api = useQxEventApi();
  // Only the ID is kept, the run may change while it is dragged.
  const [draggedId, setDraggedId] = createSignal<number | undefined>(undefined);
  const [hovered, setHovered] = createSignal<DropTarget | undefined>(undefined);
  const [saving, setSaving] = createSignal(false);
  let pointerType = "";

  const movableRun = (id: number | undefined) => args.runs().find(r => r.id === id && canMoveStart(r));
  const canDrag = (row: RunRow) => args.enabled() && !saving() && canMoveStart(row);

  /** The save to do when the dragged start is dropped on the target, undefined when it can't be dropped there. */
  const dropAction = (target: DropTarget): (() => Promise<void>) | undefined => {
    const run = movableRun(draggedId());
    if (!run || !canDrag(run)) return undefined;
    const eventId = args.eventId();
    if ("slot" in target) {
      if (target.slot === run.starttimems || !args.freeSlots().includes(target.slot)) return undefined;
      return () => api.updateRun(eventId, run.id, { starttimems: target.slot });
    }
    const other = movableRun(target.runId);
    if (!other || other.starttimems === run.starttimems) return undefined;
    return () => swapStarts(eventId, run, other);
  };

  /** Two separate calls, the first one is taken back when the second one fails. */
  const swapStarts = async (eventId: number, a: RunRow, b: RunRow) => {
    await api.updateRun(eventId, a.id, { starttimems: b.starttimems });
    try {
      await api.updateRun(eventId, b.id, { starttimems: a.starttimems });
    } catch (error) {
      try {
        await api.updateRun(eventId, a.id, { starttimems: a.starttimems });
      } catch {
        throw new Error(`Only one of the runs was changed, check the start times of both. ${errorMessage(error)}`);
      }
      throw error;
    }
  };

  const save = async (action: () => Promise<void>) => {
    setSaving(true);
    try {
      await action();
      showToast({ title: "Start time updated" });
    } catch (error) {
      showToast({ title: "Update start time error", description: errorMessage(error), variant: "destructive" });
      args.reload();
    } finally {
      setSaving(false);
    }
  };

  const endDrag = () => {
    setDraggedId(undefined);
    setHovered(undefined);
  };

  /** Props of the element the start time of the run is dragged by. */
  const dragProps = (row: RunRow) => ({
    onPointerDown: (e: PointerEvent) => { pointerType = e.pointerType; },
    onDragStart: (e: DragEvent) => {
      // A selected text is dragged, not the element.
      if (e.target !== e.currentTarget) return;
      if (pointerType !== "mouse" || !e.dataTransfer || !canDrag(row)) {
        e.preventDefault();
        return;
      }
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData(DRAG_TYPE, row.id.toString());
      setHovered(undefined);
      setDraggedId(row.id);
    },
    onDragEnd: endDrag,
  });

  /** Props of an element the start time can be dropped on. */
  const dropProps = (target: DropTarget): DropProps => ({
    get class() { return isSameTarget(hovered(), target) ? "drop-target" : ""; },
    onDragOver: e => {
      if (!e.dataTransfer?.types.includes(DRAG_TYPE)) return;
      if (!dropAction(target)) {
        setHovered(undefined);
        return;
      }
      // Allows the drop.
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      if (!isSameTarget(hovered(), target)) setHovered(target);
    },
    onDragLeave: e => {
      // Moved only between the children.
      if (e.relatedTarget instanceof Node && (e.currentTarget as Node).contains(e.relatedTarget)) return;
      setHovered(prev => isSameTarget(prev, target) ? undefined : prev);
    },
    onDrop: e => {
      if (!e.dataTransfer?.types.includes(DRAG_TYPE)) return;
      e.preventDefault();
      const action = dropAction(target);
      endDrag();
      if (action) void save(action);
    },
  });

  return { canDrag, dragProps, dropProps };
}
