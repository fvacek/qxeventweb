import type { RpcValue } from "libshv-js";
import { createSqlTable, type SqlTable } from "~/lib/SqlTable";
import { normalizedRecChngRecord, num, str, type RecChngRecord } from "~/lib/recChng";
import { compareOptional } from "~/lib/runnerEntry";
import { type RecChng, SqlOperation } from "~/schema/rpc-sql-schema";

/**
 * Flags of a run with the status they stand for, the first one set wins (same order as in QuickEvent).
 * The `disqualified` column is not used, it is generated from all the flags and so it is missing in record changes.
 */
const FLAG_STATUS = {
  disqualifiedbyorganizer: "DIS",
  mispunch: "MP",
  badcheck: "BC",
  notstart: "DNS",
  notfinish: "DNF",
  overtime: "OT",
  notcompeting: "NC",
} as const;

export type RunFlag = keyof typeof FLAG_STATUS;
export const RUN_FLAGS = Object.keys(FLAG_STATUS) as RunFlag[];

export type ResultRow = {
  id: number;
  order?: number;
  starttimems?: number;
  timems: number;
  competitor_id: number;
  firstname?: string;
  lastname?: string;
  registration?: string;
} & Partial<Record<RunFlag, boolean>>;

export function toBoolean(value: unknown): boolean {
  return value === true || value === 1 || value === "1" || value === "true";
}

export function optionalNumber(value: unknown): number | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  const n = Number(value);
  return Number.isNaN(n) ? undefined : n;
}

/** Parses the run and competitor fields common to `resultsQuery` and `classRunsQuery`. */
/** Fields of the run itself, without the competitor's name and registration. */
export function parseRunColumns(table: SqlTable, i: number): Omit<ResultRow, "order" | "firstname" | "lastname" | "registration"> {
  return {
    id: Number(table.get(i, "id")),
    starttimems: optionalNumber(table.get(i, "starttimems")),
    timems: Number(table.get(i, "timems") ?? 0),
    ...Object.fromEntries(RUN_FLAGS.map(flag => [flag, toBoolean(table.get(i, flag))])),
    competitor_id: Number(table.get(i, "competitor_id")),
  };
}

export function parseRunFields(table: SqlTable, i: number): Omit<ResultRow, "order"> {
  return {
    ...parseRunColumns(table, i),
    firstname: table.get(i, "firstname")?.toString(),
    lastname: table.get(i, "lastname")?.toString(),
    registration: table.get(i, "registration")?.toString(),
  };
}

/** Parses the result of `resultsQuery`, the rows are not ranked yet. */
export function parseResultRows(result: RpcValue): ResultRow[] {
  const table = createSqlTable(result);
  return Array.from({ length: table.rowCount() }, (_, i) => parseRunFields(table, i));
}

/** Results of `stageResultsQuery` by class ID, ranked. */
export function parseClassResultRows(result: RpcValue): Map<number, ResultRow[]> {
  const table = createSqlTable(result);
  const byClass = new Map<number, ResultRow[]>();
  for (let i = 0; i < table.rowCount(); i++) {
    const classId = Number(table.get(i, "class_id"));
    byClass.set(classId, [...byClass.get(classId) ?? [], parseRunFields(table, i)]);
  }
  return new Map([...byClass].map(([classId, rows]) => [classId, rankResults(rows)]));
}

export function isFinished(row: ResultRow): boolean {
  return row.timems > 0;
}

/** Formats a run time as `m:ss`. */
export function formatResultTime(timems: number): string {
  const totalSeconds = Math.floor(timems / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

export type ResultStatus = "OK" | typeof FLAG_STATUS[RunFlag];

/** Status of the run according to its flags, undefined when no flag is set and the runner has not finished. */
export function runStatus(row: ResultRow): ResultStatus | undefined {
  const flag = RUN_FLAGS.find(f => row[f]);
  if (flag) return FLAG_STATUS[flag];
  return isFinished(row) ? "OK" : undefined;
}

/** Like `runStatus`, but undefined also for a not competing runner who is still on course. */
export function resultStatus(row: ResultRow): ResultStatus | undefined {
  const status = runStatus(row);
  return status === "NC" && !isFinished(row) ? undefined : status;
}

/** Run time of the class winner, undefined when nobody is ranked; the rows have to be ranked. */
export function bestTimems(rows: ResultRow[]): number | undefined {
  return rows.find(row => row.order !== undefined)?.timems;
}

/** Time lost on the winner as `+m:ss`, empty for the winner and the not ranked runners. */
export function formatLoss(row: ResultRow, best: number | undefined): string {
  if (resultStatus(row) !== "OK" || best === undefined || row.timems === best) return "";
  return `+${formatResultTime(row.timems - best)}`;
}

export function isOnCourse(row: ResultRow): boolean {
  return resultStatus(row) === undefined;
}

/** Ranked runners first, then runners still on course, then the not ranked ones (MP, NC, DIS, ...). */
function resultGroup(row: ResultRow): number {
  const status = resultStatus(row);
  if (status === "OK") return 0;
  return status === undefined ? 1 : 2;
}

function compareResults(a: ResultRow, b: ResultRow): number {
  const group = resultGroup(a) - resultGroup(b);
  if (group !== 0) return group;
  if (resultGroup(a) === 1) return compareOptional(a.starttimems, b.starttimems);
  return a.timems - b.timems || compareOptional(a.starttimems, b.starttimems);
}

/**
 * Sorts finished runners by run time, then the not finished ones by start time, then the not ranked ones (MP, NC, DIS, ...),
 * and numbers the runners with status OK.
 */
export function rankResults(rows: ResultRow[]): ResultRow[] {
  let order = 0;
  return [...rows].sort(compareResults).map(row => {
    const rowOrder = resultGroup(row) === 0 ? ++order : undefined;
    return row.order === rowOrder ? row : { ...row, order: rowOrder };
  });
}

function patchRun<T extends ResultRow>(row: T, record: RecChngRecord, stageId: number | undefined): T | undefined {
  if (!record) return row;
  if ("stageid" in record && num(record.stageid) !== stageId) return undefined;
  const patched = { ...row };
  if ("timems" in record) patched.timems = num(record.timems) ?? 0;
  if ("starttimems" in record) patched.starttimems = num(record.starttimems);
  for (const flag of RUN_FLAGS) {
    if (flag in record) patched[flag] = toBoolean(record[flag]);
  }
  return patched;
}

function patchCompetitor<T extends ResultRow>(row: T, record: RecChngRecord): T {
  if (!record) return row;
  const patched = { ...row };
  if ("firstname" in record) patched.firstname = str(record.firstname);
  if ("lastname" in record) patched.lastname = str(record.lastname);
  if ("registration" in record) patched.registration = str(record.registration);
  return patched;
}

export type ClassRunsChange<T> = {
  rows: T[];
  /** The change may add rows that are not loaded, and it carries too little data to add them locally. */
  reload: boolean;
};

/** Applies a record change to the class results rows, keeping them ranked. */
export function applyRecChngToResults(
  rows: ResultRow[],
  recchng: RecChng,
  stageId: number | undefined,
  classId: number | undefined,
): ClassRunsChange<ResultRow> {
  return applyRecChngToClassRuns(rows, recchng, stageId, classId, { arrange: rankResults });
}

/**
 * Applies a record change to the rows of a class, `arrange` orders them after the change
 * and `patchRun` applies the changed run fields specific to the row type.
 * Not running runs are removed unless `keepNotRunning` is set.
 * All runs of the class are loaded, so only a run entering the stage / race, or a competitor
 * entering the class, needs a reload.
 */
export function applyRecChngToClassRuns<T extends ResultRow>(
  rows: T[],
  recchng: RecChng,
  stageId: number | undefined,
  classId: number | undefined,
  options: { arrange: (rows: T[]) => T[]; patchRun?: (row: T, record: RecChngRecord) => T; keepNotRunning?: boolean },
): ClassRunsChange<T> {
  const { arrange, patchRun: patchOwnFields = (row: T) => row, keepNotRunning = false } = options;
  const { table, id, op } = recchng;
  const unchanged = { rows, reload: false };
  if (typeof id !== "number") return unchanged;
  const record = normalizedRecChngRecord(recchng);
  const removeRows = (keep: (r: T) => boolean): ClassRunsChange<T> =>
    rows.every(keep) ? unchanged : { rows: arrange(rows.filter(keep)), reload: false };

  switch (table) {
    case "runs": {
      if (op === SqlOperation.Delete) return removeRows(r => r.id !== id);
      // The class of the run is not known here.
      if (op === SqlOperation.Insert) return { rows, reload: stageId !== undefined && num(record?.stageid) === stageId };
      if (op !== SqlOperation.Update) return unchanged;
      const row = rows.find(r => r.id === id);
      if (!row) {
        const entersResults = !!record && ((!keepNotRunning && toBoolean(record.isrunning)) || num(record.stageid) === stageId);
        return { rows, reload: entersResults };
      }
      const stopsRunning = !keepNotRunning && !!record && "isrunning" in record && !toBoolean(record.isrunning);
      const patched = stopsRunning ? undefined : patchRun(row, record, stageId);
      if (!patched) return removeRows(r => r.id !== id);
      const changed = patchOwnFields(patched, record);
      return { rows: arrange(rows.map(r => r.id === id ? changed : r)), reload: false };
    }

    case "competitors": {
      if (op === SqlOperation.Delete) return removeRows(r => r.competitor_id !== id);
      const recordClassId = record && "classid" in record ? num(record.classid) : undefined;
      // A new competitor's runs are written after the competitor, the debounced reload waits for them.
      if (op === SqlOperation.Insert) return { rows, reload: classId !== undefined && recordClassId === classId };
      if (op !== SqlOperation.Update) return unchanged;
      const listed = rows.some(r => r.competitor_id === id);
      if (record && "classid" in record && recordClassId !== classId) {
        return listed ? removeRows(r => r.competitor_id !== id) : unchanged;
      }
      if (!listed) return { rows, reload: recordClassId !== undefined && recordClassId === classId };
      return { rows: rows.map(r => r.competitor_id === id ? patchCompetitor(r, record) : r), reload: false };
    }

    default:
      return unchanged;
  }
}
