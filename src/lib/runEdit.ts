import { makeMap, type RpcValue } from "libshv-js";
import { formatStartTime } from "~/lib/runnerEntry";
import { formatResultTime, isFinished, RUN_FLAGS, type RunFlag } from "~/lib/results";
import { CARD_FLAGS, type CardFlag, type RunRow } from "~/lib/runs";
import { SqlOperation } from "~/schema/rpc-sql-schema";

const COMPETITOR_FIELDS = ["lastname", "firstname", "registration"] as const;
export type RunTextField = typeof COMPETITOR_FIELDS[number] | "siid" | "starttimems" | "finishtimems" | "timems";

/** Flags editable in the run dialog, `isrunning` doesn't affect the result status like the others. */
export const RUN_EDIT_FLAGS = ["isrunning", ...RUN_FLAGS] as const;
export type RunEditFlag = "isrunning" | RunFlag | CardFlag;

/** Values edited in the run dialog, a field not edited yet is missing. */
export type RunEdit = {
  text: Partial<Record<RunTextField, string>>;
  flags: Partial<Record<RunEditFlag, boolean>>;
};

/** Changed columns only; a present key with undefined clears the value, undefined is the null of SHV RPC. */
export type RunChange = {
  run: Partial<Record<"siid" | "starttimems" | "finishtimems" | "timems", number | undefined> & Record<RunEditFlag, boolean>>;
  competitor: Partial<Record<typeof COMPETITOR_FIELDS[number], string | undefined>>;
};

export type RunEditResult = {
  /** The row as it will be after the save. */
  row: RunRow;
  change: RunChange;
  errors: Partial<Record<RunTextField, string>>;
};

/** Where a new competitor is inserted, the edited run is the one in `stageId`, the other stages get a run too. */
export type NewRunTarget = { classId: number; className: string; stageId: number; stageCount: number };

/** Blank row edited in the dialog of a new run, the IDs are assigned by the DB. */
export const NEW_RUN_ROW: RunRow = { id: 0, competitor_id: 0, isrunning: true, timems: 0 };

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Parses a time of day `h:mm[:ss[.zzz]]` to msec since the stage start, undefined when it is not valid.
 * A time more than 12 hours before the stage start belongs to the next day (a night stage).
 */
export function parseTimeOfDay(text: string, stageStart: Date): number | undefined {
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec(text.trim());
  if (!match) return undefined;
  const [hours, minutes, seconds] = [match[1], match[2], match[3] ?? "0"].map(Number);
  if (hours > 23 || minutes > 59 || seconds > 59) return undefined;
  const date = new Date(stageStart);
  date.setHours(hours, minutes, seconds, Number((match[4] ?? "").padEnd(3, "0")));
  if (stageStart.getTime() - date.getTime() > DAY_MS / 2) date.setDate(date.getDate() + 1);
  return date.getTime() - stageStart.getTime();
}

/** Parses a run time `m:ss[.zzz]` to msec, undefined when it is not valid. */
export function parseResultTime(text: string): number | undefined {
  const match = /^(\d{1,4}):([0-5]\d)(?:\.(\d{1,3}))?$/.exec(text.trim());
  if (!match) return undefined;
  return (Number(match[1]) * 60 + Number(match[2])) * 1000 + Number((match[3] ?? "").padEnd(3, "0"));
}

/** Text of the row's value as shown in the dialog. */
export function runFieldText(row: RunRow, field: RunTextField, stageStart: Date | undefined): string {
  switch (field) {
    case "siid": return row.siid ? row.siid.toString() : "";
    case "starttimems":
    case "finishtimems": return formatStartTime(row[field], stageStart);
    case "timems": return isFinished(row) ? formatResultTime(row.timems) : "";
    default: return row[field] ?? "";
  }
}

/** Run time as QuickEvent computes it, except that it doesn't use the start / finish gate times. */
function computedTime(row: RunRow): number | undefined {
  if (row.starttimems === undefined || !row.finishtimems) return undefined;
  return row.finishtimems - row.starttimems + (row.penaltytimems ?? 0);
}

/**
 * Applies the edit to the row. Times are shown without milliseconds, so a field counts as changed only when its text
 * differs from the shown one. The run time follows a changed start or finish time unless it is edited itself.
 */
export function applyRunEdit(row: RunRow, edit: RunEdit, stageStart: Date | undefined): RunEditResult {
  const edited: RunRow = { ...row };
  const change: RunChange = { run: {}, competitor: {} };
  const errors: RunEditResult["errors"] = {};

  /** The new text of a changed field. */
  const changedText = (field: RunTextField): string | undefined => {
    const text = edit.text[field]?.trim();
    return text === runFieldText(row, field, stageStart).trim() ? undefined : text;
  };

  for (const field of COMPETITOR_FIELDS) {
    const text = changedText(field);
    if (text === undefined) continue;
    edited[field] = text || undefined;
    change.competitor[field] = text || undefined;
  }

  const siid = changedText("siid");
  if (siid !== undefined) {
    if (/^\d{0,9}$/.test(siid)) {
      edited.siid = siid ? Number(siid) : undefined;
      change.run.siid = edited.siid;
    } else {
      errors.siid = "Enter a number";
    }
  }

  for (const field of ["starttimems", "finishtimems"] as const) {
    const text = changedText(field);
    if (text === undefined) continue;
    const msec = text && stageStart ? parseTimeOfDay(text, stageStart) : undefined;
    if (text && msec === undefined) {
      errors[field] = "Enter time as hh:mm:ss";
      continue;
    }
    edited[field] = msec;
    change.run[field] = msec;
  }

  if (edit.text.timems !== undefined) {
    const text = changedText("timems");
    if (text !== undefined) {
      const msec = text ? parseResultTime(text) : undefined;
      if (text && msec === undefined) {
        errors.timems = "Enter time as m:ss";
      } else {
        edited.timems = msec ?? 0;
        change.run.timems = msec;
      }
    }
  } else if ("starttimems" in change.run || "finishtimems" in change.run) {
    const msec = computedTime(edited);
    if (msec !== undefined && msec <= 0) {
      errors.finishtimems ??= "Finish has to be after start";
    } else if ((msec ?? 0) !== row.timems) {
      edited.timems = msec ?? 0;
      change.run.timems = msec;
    }
  }

  for (const flag of [...RUN_EDIT_FLAGS, ...CARD_FLAGS]) {
    const value = edit.flags[flag];
    if (value === undefined || value === (row[flag] ?? false)) continue;
    edited[flag] = value;
    change.run[flag] = value;
  }

  return { row: edited, change, errors };
}

/** Params of qxeventd's `updateRun` changing an existing run. */
export function updateRunRpcParams(runId: number, run: RunChange["run"]) {
  return makeMap({ run_id: runId, run: makeMap(run), op: SqlOperation.Update });
}

/** Params of qxeventd's `updateCompetitor` inserting a competitor to the class. */
export function insertCompetitorRpcParams(classId: number, competitor: RunChange["competitor"]) {
  return makeMap({ competitor: makeMap({ classid: classId, ...competitor }), op: SqlOperation.Insert });
}

type BatchRecord = Record<string, string | number | boolean | undefined>;

/** `Update` command of qxeventd's `transactionBatch`, it fails when the record does not have the `expected` values. */
function updateCommand(table: string, id: number, record: BatchRecord, expected: BatchRecord) {
  return makeMap({ Update: makeMap({ table, id, record: makeMap(record), expected: makeMap(expected) }) });
}

function createCommand(table: string, record: BatchRecord) {
  return makeMap({ Create: makeMap({ table, record: makeMap(record) }) });
}

function deleteCommand(table: string, id: number) {
  return makeMap({ Delete: makeMap({ table, id }) });
}

const TIME_COLUMNS = ["starttimems", "finishtimems", "timems"] as const;

/**
 * Values the run must still have in the DB to apply the change: the changed columns, all the times when any of them
 * changes, they depend on each other. The row has no null run time, 0 can be null in the DB too, so it is not checked.
 * The penalty is not checked, it cannot be in a batch command.
 */
export function expectedRunValues(row: RunRow, run: RunChange["run"]): BatchRecord {
  const columns = new Set(Object.keys(run) as (keyof RunChange["run"])[]);
  if (TIME_COLUMNS.some(column => columns.has(column))) TIME_COLUMNS.forEach(column => columns.add(column));
  if (!row.timems) columns.delete("timems");
  return Object.fromEntries([...columns].map(column => [column, row[column] ?? (typeof run[column] === "boolean" ? false : undefined)]));
}

/** Values the competitor must still have in the DB to apply the change, the changed columns. */
export function expectedCompetitorValues(row: RunRow, competitor: RunChange["competitor"]): BatchRecord {
  return Object.fromEntries((Object.keys(competitor) as (keyof RunChange["competitor"])[]).map(column => [column, row[column]]));
}

/**
 * Params of qxeventd's `transactionBatch` saving the competitor and their runs edited from the rows. Everything is saved
 * or nothing, it fails when any changed value was changed by somebody else since the rows were read.
 */
export function saveCompetitorRunsRpcParams(
  competitor: { row: RunRow; change: RunChange["competitor"] },
  runs: { row: RunRow; change: RunChange["run"] }[],
) {
  const commands: RpcValue[] = Object.keys(competitor.change).length === 0 ? [] : [
    updateCommand("competitors", competitor.row.competitor_id, competitor.change, expectedCompetitorValues(competitor.row, competitor.change)),
  ];
  for (const { row, change } of runs) {
    if (Object.keys(change).length > 0) commands.push(updateCommand("runs", row.id, change, expectedRunValues(row, change)));
  }
  return makeMap({ commands });
}

/**
 * Params of qxeventd's `transactionBatch` inserting the runs of a just inserted competitor, all of them or none.
 * With `competitor`, its fields are set again, they may be changed since the competitor was inserted by a failed save.
 */
export function insertCompetitorRunsRpcParams(competitorId: number, runs: { stageId: number; run: RunChange["run"] }[], competitor?: RunChange["competitor"]) {
  const commands: RpcValue[] = competitor ? [updateCommand("competitors", competitorId, competitor, {})] : [];
  for (const { stageId, run } of runs) commands.push(createCommand("runs", { competitorid: competitorId, stageid: stageId, ...run }));
  return makeMap({ commands });
}

/**
 * Params of qxeventd's `transactionBatch` deleting the competitor with the runs, all of them or none.
 * It fails when the competitor has another run, the competitor cannot be deleted then.
 */
export function deleteCompetitorRpcParams(competitorId: number, runIds: number[]) {
  return makeMap({ commands: [...runIds.map(id => deleteCommand("runs", id)), deleteCommand("competitors", competitorId)] });
}

/**
 * Params of qxeventd's `transactionBatch` swapping the start times of two runs. Both are changed or none of them,
 * it fails when the start time of any of them was changed in the meantime.
 */
export function swapStartsRpcParams(a: Pick<RunRow, "id" | "starttimems">, b: Pick<RunRow, "id" | "starttimems">) {
  return makeMap({ commands: [
    updateCommand("runs", a.id, { starttimems: b.starttimems }, { starttimems: a.starttimems }),
    updateCommand("runs", b.id, { starttimems: a.starttimems }, { starttimems: b.starttimems }),
  ] });
}

/**
 * Drops the edits of the fields changed between the `prev` and `next` row by somebody else, their new values are shown then.
 * @returns the edit without them and the dropped fields
 */
export function dropChangedEdits(edit: RunEdit, prev: RunRow, next: RunRow): { edit: RunEdit; dropped: (RunTextField | RunEditFlag)[] } {
  const text = { ...edit.text };
  const flags = { ...edit.flags };
  const dropped: (RunTextField | RunEditFlag)[] = [];
  for (const field of Object.keys(text) as RunTextField[]) {
    if (prev[field] !== next[field]) {
      delete text[field];
      dropped.push(field);
    }
  }
  for (const flag of Object.keys(flags) as RunEditFlag[]) {
    if ((prev[flag] ?? false) !== (next[flag] ?? false)) {
      delete flags[flag];
      dropped.push(flag);
    }
  }
  return { edit: { text, flags }, dropped };
}
