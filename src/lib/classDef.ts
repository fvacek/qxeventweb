import type { RpcValue } from "libshv-js";
import { createSqlTable } from "~/lib/SqlTable";

/** A class run in a stage with its start definition, start and interval in minutes. */
export type ClassDef = {
  id: number;
  name: string;
  start: number;
  interval: number;
  mapCount: number;
};

/** Parses the result of `classesQuery`. */
export function parseClassDefs(result: RpcValue): ClassDef[] {
  const table = createSqlTable(result);
  return Array.from({ length: table.rowCount() }, (_, i) => ({
    id: Number(table.get(i, "id")),
    name: String(table.get(i, "name")),
    start: Number(table.get(i, "startTimeMin")),
    interval: Number(table.get(i, "startIntervalMin")),
    mapCount: Number(table.get(i, "mapCount")),
  }));
}

/** Start slots of the class not taken by the given start times, in msec since the stage start; none without a start interval. */
export function freeStartSlots(classDef: ClassDef, takenStartTimes: (number | undefined)[]): number[] {
  if (!classDef.interval) return [];
  const taken = new Set(takenStartTimes);
  return Array.from({ length: classDef.mapCount }, (_, i) => (classDef.start + i * classDef.interval) * 60 * 1000)
    .filter(slot => !taken.has(slot));
}
