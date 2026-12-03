import { createMemo, type JSX } from "solid-js";
import type { DropProps } from "~/components/startTimeDrag";
import type { SortState } from "~/components/ui/table";
import { freeStartSlots, type ClassDef } from "~/lib/classDef";
import { formatStartTime } from "~/lib/runnerEntry";
import { slotsBetweenRuns } from "~/lib/runs";

/**
 * Returns a `renderGap` of `Table` marking the free start slots of the class between two rows. The rows have to be
 * sorted by `startTime` by default, nothing is marked when the table is sorted by a column other than `starttimems`.
 */
export function createFreeStartGaps<R>(args: {
  classDef: () => ClassDef | undefined;
  /** Rows holding a start slot. */
  slotRows: () => R[];
  startTime: (row: R) => number | undefined;
  stageStart: () => Date | undefined;
  /** Props making the mark a drop target for its first free slot. */
  dropProps?: (slot: number) => DropProps;
}): (prev: R | undefined, next: R | undefined, sort: SortState | null) => JSX.Element {
  const freeSlots = createMemo(() => {
    const cd = args.classDef();
    return cd ? freeStartSlots(cd, args.slotRows().map(args.startTime)) : [];
  });

  return (prev, next, sort) => {
    if (sort && sort.column !== "starttimems") return undefined;
    const [earlier, later] = sort?.direction === "desc" ? [next, prev] : [prev, next];
    const slots = slotsBetweenRuns(freeSlots(), earlier, later, args.startTime);
    if (slots.length === 0) return undefined;
    const time = (slot: number) => formatStartTime(slot, args.stageStart());
    const dropProps = args.dropProps?.(slots[0]);
    return (
      // Covers also the padding of the table cell, so the whole line is the drop target.
      <div {...dropProps} class={`-my-[5px] py-[5px] ${dropProps?.class ?? ""}`}>
        <div class="border-l-4 border-highlight pl-2 text-xs font-medium text-highlight">
          {slots.length === 1
            ? `Free start ${time(slots[0])}`
            : `${slots.length} free starts ${time(slots[0])} – ${time(slots[slots.length - 1])}`}
        </div>
      </div>
    );
  };
}
