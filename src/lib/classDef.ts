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
