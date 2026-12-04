import { makeMap } from "libshv-js";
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

/**
 * Params of qxeventd's `transactionBatch` swapping the start times of two runs. Both are changed or none of them,
 * it fails when the start time of any of them was changed in the meantime.
 */
export function swapStartsRpcParams(a: Pick<RunRow, "id" | "starttimems">, b: Pick<RunRow, "id" | "starttimems">) {
  const setStart = (id: number, starttimems: number | undefined, expected: number | undefined) => makeMap({
    Update: makeMap({ table: "runs", id, record: makeMap({ starttimems }), expected: makeMap({ starttimems: expected }) }),
  });
  return makeMap({ commands: [setStart(a.id, b.starttimems, a.starttimems), setStart(b.id, a.starttimems, b.starttimems)] });
}

/** Params of qxeventd's `updateRun` inserting a run of the competitor. */
export function insertRunRpcParams(competitorId: number, stageId: number, run: RunChange["run"]) {
  return makeMap({ run: makeMap({ competitorid: competitorId, stageid: stageId, ...run }), op: SqlOperation.Insert });
}

/** Params of qxeventd's `updateCompetitor` inserting a competitor to the class. */
export function insertCompetitorRpcParams(classId: number, competitor: RunChange["competitor"]) {
  return makeMap({ competitor: makeMap({ classid: classId, ...competitor }), op: SqlOperation.Insert });
}

/** Params of qxeventd's `updateCompetitor` changing an existing competitor. */
export function updateCompetitorRpcParams(competitorId: number, competitor: RunChange["competitor"]) {
  return makeMap({ competitor_id: competitorId, competitor: makeMap(competitor), op: SqlOperation.Update });
}

/** Params of qxeventd's `updateRun` deleting a run. */
export function deleteRunRpcParams(runId: number) {
  return makeMap({ run_id: runId, op: SqlOperation.Delete });
}

/** Params of qxeventd's `updateCompetitor` deleting a competitor. */
export function deleteCompetitorRpcParams(competitorId: number) {
  return makeMap({ competitor_id: competitorId, op: SqlOperation.Delete });
}
