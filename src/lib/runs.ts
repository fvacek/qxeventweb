import type { RpcValue } from "libshv-js";
import { createSqlTable, type SqlTable } from "~/lib/SqlTable";
import { num, type RecChngRecord } from "~/lib/recChng";
import { applyRecChngToClassRuns, isFinished, optionalNumber, parseRunColumns, parseRunFields, RUN_FLAGS, toBoolean, type ClassRunsChange, type ResultRow } from "~/lib/results";
import { compareOptional } from "~/lib/runnerEntry";
import type { RecChng } from "~/schema/rpc-sql-schema";

/** Flags of the rented SI card: rented (or the rent requested) and returned. */
export const CARD_FLAGS = ["cardlent", "cardreturned"] as const;
export type CardFlag = typeof CARD_FLAGS[number];

/** Row of the Runs tab; like the start time, the finish time is relative to the stage start. */
export type RunRow = Omit<ResultRow, "order"> & { isrunning: boolean; siid?: number; finishtimems?: number; penaltytimems?: number }
  & Partial<Record<CardFlag, boolean>>;

/** Run columns of the Runs tab queries, see `RUN_COLUMNS` in sql.ts. */
function parseRunOnlyRow(table: SqlTable, i: number): RunRow {
  return {
    ...parseRunColumns(table, i),
    isrunning: toBoolean(table.get(i, "isrunning")),
    siid: optionalNumber(table.get(i, "siid")),
    finishtimems: optionalNumber(table.get(i, "finishtimems")),
    penaltytimems: optionalNumber(table.get(i, "penaltytimems")),
    ...Object.fromEntries(CARD_FLAGS.map(flag => [flag, toBoolean(table.get(i, flag))])),
  };
}

/** Parses the result of `classRunsQuery`. */
export function parseRunRows(result: RpcValue): RunRow[] {
  const table = createSqlTable(result);
  return Array.from({ length: table.rowCount() }, (_, i) => ({ ...parseRunOnlyRow(table, i), ...parseRunFields(table, i) }));
}

/**
 * Parses the result of `competitorRunsQuery` to the runs by stage ID, the first one when a stage has more of them.
 * The competitor's name and registration are missing in the rows.
 */
export function parseStageRunRows(result: RpcValue): Map<number, RunRow> {
  const table = createSqlTable(result);
  const byStage = new Map<number, RunRow>();
  for (let i = 0; i < table.rowCount(); i++) {
    const stageId = Number(table.get(i, "stageid"));
    if (!byStage.has(stageId)) byStage.set(stageId, parseRunOnlyRow(table, i));
  }
  return byStage;
}

/** Sorts by start time, runs without one last. */
export function sortRuns(rows: RunRow[]): RunRow[] {
  return [...rows].sort((a, b) => compareOptional(a.starttimems, b.starttimems) || a.id - b.id);
}

function patchRunRow(row: RunRow, record: RecChngRecord): RunRow {
  if (!record) return row;
  const patched = { ...row };
  if ("isrunning" in record) patched.isrunning = toBoolean(record.isrunning);
  if ("siid" in record) patched.siid = num(record.siid);
  if ("finishtimems" in record) patched.finishtimems = num(record.finishtimems);
  if ("penaltytimems" in record) patched.penaltytimems = num(record.penaltytimems);
  for (const flag of CARD_FLAGS) {
    if (flag in record) patched[flag] = toBoolean(record[flag]);
  }
  return patched;
}

/** Applies a record change to the class runs, keeping them sorted by start time. */
export function applyRecChngToRuns(
  rows: RunRow[],
  recchng: RecChng,
  stageId: number | undefined,
  classId: number | undefined,
): ClassRunsChange<RunRow> {
  return applyRecChngToClassRuns(rows, recchng, stageId, classId, { arrange: sortRuns, patchRun: patchRunRow, keepNotRunning: true });
}

/** Rent status of the run's SI card as QuickEvent shows it, `inRentTable` when the card is in the event's table of rented cards. */
export function cardRentStatus(row: RunRow, inRentTable: boolean): string {
  if (row.cardreturned) return "Rented and returned";
  return row.cardlent || inRentTable ? "Rented card" : "Not a rented card";
}

/** The start time can be moved by drag and drop only while the run has no result: no finish, time nor flag. */
export function canMoveStart(row: RunRow): boolean {
  return !row.finishtimems && !isFinished(row) && !RUN_FLAGS.some(flag => row[flag]);
}

/**
 * Free start slots between two adjacent rows sorted by start time, runs without one last. `earlier` is missing
 * before the first row, `later` after the last one. A free slot equal to a row's start (of a not running run) follows that row.
 */
export function slotsBetweenRuns<R>(
  slots: number[],
  earlier: R | undefined,
  later: R | undefined,
  startTime: (row: R) => number | undefined,
): number[] {
  const from = earlier ? startTime(earlier) ?? Infinity : -Infinity;
  const to = (later && startTime(later)) ?? Infinity;
  return slots.filter(slot => slot >= from && slot < to);
}
