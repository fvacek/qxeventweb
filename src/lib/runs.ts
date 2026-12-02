import type { RpcValue } from "libshv-js";
import { createSqlTable } from "~/lib/SqlTable";
import { num, type RecChngRecord } from "~/lib/recChng";
import { applyRecChngToClassRuns, optionalNumber, parseRunFields, type ClassRunsChange, type ResultRow } from "~/lib/results";
import { compareOptional } from "~/lib/runnerEntry";
import type { RecChng } from "~/schema/rpc-sql-schema";

/** Row of the Runs tab; the run time is there only to derive the status. */
export type RunRow = Omit<ResultRow, "order"> & { siid?: number };

/** Parses the result of `classRunsQuery`. */
export function parseRunRows(result: RpcValue): RunRow[] {
  const table = createSqlTable(result);
  return Array.from({ length: table.rowCount() }, (_, i) => ({
    ...parseRunFields(table, i),
    siid: optionalNumber(table.get(i, "siid")),
  }));
}

/** Sorts by start time, runs without one last. */
export function sortRuns(rows: RunRow[]): RunRow[] {
  return [...rows].sort((a, b) => compareOptional(a.starttimems, b.starttimems) || a.id - b.id);
}

function patchSiid(row: RunRow, record: RecChngRecord): RunRow {
  return record && "siid" in record ? { ...row, siid: num(record.siid) } : row;
}

/** Applies a record change to the class runs, keeping them sorted by start time. */
export function applyRecChngToRuns(
  rows: RunRow[],
  recchng: RecChng,
  stageId: number | undefined,
  classId: number | undefined,
): ClassRunsChange<RunRow> {
  return applyRecChngToClassRuns(rows, recchng, stageId, classId, { arrange: sortRuns, patchRun: patchSiid });
}
