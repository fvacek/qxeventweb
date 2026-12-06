/**
 * SQL queries of the event DB (QuickEvent's schema), the only place the web client
 * depends on its table and column names.
 */
import { RUN_FLAGS } from "~/lib/results";
import { CARD_FLAGS } from "~/lib/runs";

export function sqlQuotedString(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

/** Integer interpolated into SQL, guards against a non-integer sneaking in. */
function sqlInt(value: number): string {
  if (!Number.isInteger(value)) throw new Error(`Not an integer SQL value: ${value}`);
  return value.toString();
}

export const CONFIG_QUERY = "SELECT * FROM config";

/** Classes run in the stage with their start definitions, see `parseClassDefs`. */
export function classesQuery(stage: number): string {
  return `SELECT classes.id, classes.name,
      classdefs.startTimeMin, classdefs.startIntervalMin, classdefs.lastStartTimeMin, classdefs.mapCount
    FROM classes, classdefs
    WHERE classdefs.classid = classes.id AND classdefs.stageid = ${sqlInt(stage)}
    ORDER BY classes.name`;
}

/** SELECT list of the runs / late entries queries, it has to match `SqlRunnerRowSchema`. */
const RUNNER_ROW_COLUMNS = `runs.id AS run_id, runs.siid, runs.starttimems,
  competitors.id AS competitor_id, competitors.firstname, competitors.lastname, competitors.registration,
  qxchanges.id AS qxchange_id, qxchanges.created AS qxchange_created,
  qxchanges.status AS qxchange_status, qxchanges.status_message AS qxchange_status_message,
  qxchanges.paid AS qxchange_paid,
  qxchanges.data AS qxchange_data, qxchanges.user_id AS qxchange_user_id`;

/** Running runs of a class in the stage, each with its pending late entry if any; see `parseRunnerRows`. */
export function runsQuery(classId: number, stage: number): string {
  return `SELECT ${RUNNER_ROW_COLUMNS},
      classes.name AS class_name
    FROM runs
    INNER JOIN competitors ON runs.competitorid = competitors.id
    INNER JOIN classes ON competitors.classid = classes.id
    LEFT JOIN qxchanges ON runs.id = qxchanges.foreign_id AND qxchanges.foreign_table = 'runs'
      AND qxchanges.data_type = 'LateEntry'
      AND qxchanges.status = 'Pending'
    WHERE runs.stageid = ${sqlInt(stage)}
      AND competitors.classid = ${sqlInt(classId)}
      AND runs.isRunning = true
    ORDER BY runs.starttimems ASC`;
}

/**
 * Late entries of the stage, newest first; see `parseRunnerEntryRows`.
 * @param ownerId when set, only this user's ones.
 * @param changeId when set, only this one.
 */
export function lateEntriesQuery(stage: number, ownerId: string | undefined, changeId?: number): string {
  const ownerFilter = ownerId === undefined ? "" : `AND qxchanges.user_id = ${sqlQuotedString(ownerId)}`;
  const changeFilter = changeId === undefined ? "" : `AND qxchanges.id = ${sqlInt(changeId)}`;
  return `SELECT ${RUNNER_ROW_COLUMNS},
      COALESCE(classes.name, qxclasses.name) AS class_name
    FROM qxchanges
    LEFT JOIN runs ON runs.id = qxchanges.foreign_id AND qxchanges.foreign_table = 'runs' AND qxchanges.data_type = 'LateEntry'
    LEFT JOIN competitors ON runs.competitorid = competitors.id
    LEFT JOIN classes ON competitors.classid = classes.id
    LEFT JOIN classes AS qxclasses ON qxclasses.id = qxchanges.foreign_id AND qxchanges.foreign_table = 'classes' AND qxchanges.data_type = 'LateEntry'
    WHERE qxchanges.stage_id = ${sqlInt(stage)}
      ${ownerFilter}
      ${changeFilter}
    ORDER BY qxchanges.id DESC`;
}

const RUN_FLAG_COLUMNS = RUN_FLAGS.map(flag => `runs.${flag}`).join(", ");

/** Running runs of a class in the stage with their result fields; see `parseResultRows`. */
export function resultsQuery(classId: number, stage: number): string {
  return `SELECT runs.id, runs.starttimems, runs.timems, ${RUN_FLAG_COLUMNS},
      competitors.id as competitor_id, competitors.firstname, competitors.lastname, competitors.registration
    FROM runs
    INNER JOIN competitors ON runs.competitorid = competitors.id
    WHERE runs.stageid = ${sqlInt(stage)}
      AND competitors.classid = ${sqlInt(classId)}
      AND runs.isRunning = true`;
}

/** Running runs of the classes in the stage with their result fields and `class_id`; see `parseClassResultRows`. */
export function stageResultsQuery(classIds: number[], stage: number): string {
  if (classIds.length === 0) throw new Error("No class to query the results of");
  return `SELECT runs.id, runs.starttimems, runs.timems, ${RUN_FLAG_COLUMNS},
      competitors.id as competitor_id, competitors.firstname, competitors.lastname, competitors.registration,
      competitors.classid AS class_id
    FROM runs
    INNER JOIN competitors ON runs.competitorid = competitors.id
    WHERE runs.stageid = ${sqlInt(stage)}
      AND competitors.classid IN (${classIds.map(sqlInt).join(", ")})
      AND runs.isRunning = true`;
}

/** Columns of the runs table in the Runs tab queries, see `parseRunRows`. */
const RUN_COLUMNS = `runs.id, runs.isrunning, runs.siid, runs.starttimems, runs.finishtimems, runs.penaltytimems, runs.timems, ${RUN_FLAG_COLUMNS},
      ${CARD_FLAGS.map(flag => `runs.${flag}`).join(", ")}`;

/** SELECT list of the Runs tab queries with the competitor, see `parseRunRows`. */
const COMPETITOR_AND_RUN_COLUMNS = `${RUN_COLUMNS},
      competitors.id AS competitor_id, competitors.firstname, competitors.lastname, competitors.registration`;

/** All runs of a class in the stage for the Runs tab, also the not running ones; see `parseRunRows`. */
export function classRunsQuery(classId: number, stage: number): string {
  return `SELECT ${COMPETITOR_AND_RUN_COLUMNS}
    FROM runs
    INNER JOIN competitors ON runs.competitorid = competitors.id
    WHERE runs.stageid = ${sqlInt(stage)}
      AND competitors.classid = ${sqlInt(classId)}`;
}

/** SI numbers in the event's table of rented cards. */
export const RENTED_CARDS_QUERY = "SELECT siid FROM lentcards WHERE NOT ignored";

/** The last card read out for the run, see `parseReadCard`. */
export function runCardQuery(runId: number): string {
  return `SELECT id, siId, checkTime, startTime, finishTime, punches
    FROM cards
    WHERE runId = ${sqlInt(runId)}
    ORDER BY id DESC
    LIMIT 1`;
}

/**
 * The competitor's runs in all the stages with the stage ID, see `parseStageRunRows`. Without the competitor's fields,
 * they are the same in every stage and the caller has them already.
 */
export function competitorRunsQuery(competitorId: number): string {
  return `SELECT ${RUN_COLUMNS}, runs.competitorid AS competitor_id, runs.stageid
    FROM runs
    WHERE runs.competitorid = ${sqlInt(competitorId)}
    ORDER BY runs.stageid, runs.id`;
}

/** IDs of the competitor's runs in all the stages. */
export function competitorRunIdsQuery(competitorId: number): string {
  return `SELECT id FROM runs WHERE competitorid = ${sqlInt(competitorId)} ORDER BY stageid, id`;
}

export function registrationQuery(registration: string): string {
  return `SELECT * FROM registrations WHERE registrations.registration = ${sqlQuotedString(registration)}`;
}

/** Letters with diacritics by their base letter. */
const LETTER_VARIANTS: Record<string, string> = {
  a: "áäàâãåąă", c: "čćç", d: "ďđ", e: "éěëèêęė", g: "ğģ", i: "íìîïį", k: "ķ", l: "ĺľłļ", n: "ňńñņ",
  o: "óöôőòõø", r: "řŕ", s: "šśşș", t: "ťţț", u: "úůüűùûųū", y: "ýÿ", z: "žźż",
};
const BASE_LETTERS = new Map(Object.entries(LETTER_VARIANTS).flatMap(([base, variants]) => [...variants].map(v => [v, base] as const)));

/**
 * SQLite GLOB pattern matching the text regardless of case and diacritics, without the surrounding wildcards.
 * LIKE ignores the case of ASCII letters only and doesn't know diacritics at all.
 */
export function globPattern(text: string): string {
  return [...text.normalize("NFC").toLowerCase()].map(char => {
    if ("*?[".includes(char)) return `[${char}]`;
    const base = BASE_LETTERS.get(char) ?? char;
    const letters = base + (LETTER_VARIANTS[base] ?? "");
    const upper = letters.toUpperCase();
    return upper === letters ? char : `[${letters}${upper}]`;
  }).join("");
}

const REGISTRATION_SEARCH_LIMIT = 50;

/**
 * Registrations containing all the words of the text in the name or registration,
 * those with the last name or registration starting with the first word go first.
 */
export function searchRegistrationsQuery(text: string): string {
  const patterns = text.split(/\s+/).filter(word => word).map(globPattern);
  if (patterns.length === 0) throw new Error("Empty registration search text");
  const searched = "COALESCE(lastname, '') || ' ' || COALESCE(firstname, '') || ' ' || COALESCE(registration, '')";
  const start = sqlQuotedString(`${patterns[0]}*`);
  return `SELECT firstname, lastname, registration, siid
    FROM registrations
    WHERE ${patterns.map(pattern => `(${searched}) GLOB ${sqlQuotedString(`*${pattern}*`)}`).join(" AND ")}
    ORDER BY COALESCE(lastname GLOB ${start}, 0) OR COALESCE(registration GLOB ${start}, 0) DESC,
      lastname, firstname, registration
    LIMIT ${REGISTRATION_SEARCH_LIMIT}`;
}
