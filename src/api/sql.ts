/**
 * SQL queries of the event DB (QuickEvent's schema), the only place the web client
 * depends on its table and column names.
 */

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
      classdefs.startTimeMin, classdefs.startIntervalMin, classdefs.mapCount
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
export function runsQuery(className: string, stage: number): string {
  return `SELECT ${RUNNER_ROW_COLUMNS},
      classes.name AS class_name
    FROM runs
    INNER JOIN competitors ON runs.competitorid = competitors.id
    INNER JOIN classes ON competitors.classid = classes.id AND classes.name = ${sqlQuotedString(className)}
    LEFT JOIN qxchanges ON runs.id = qxchanges.foreign_id AND qxchanges.foreign_table = 'runs'
      AND qxchanges.data_type = 'LateEntry'
      AND qxchanges.status = 'Pending'
    WHERE runs.stageid = ${sqlInt(stage)}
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

/** Running runs of a class in the stage with their result fields; see `parseResultRows`. */
export function resultsQuery(className: string, stage: number): string {
  return `SELECT runs.id, runs.starttimems, runs.timems, runs.disqualified, runs.mispunch, runs.notcompeting,
      competitors.id as competitor_id, competitors.firstname, competitors.lastname, competitors.registration
    FROM runs
    INNER JOIN competitors ON runs.competitorid = competitors.id
    INNER JOIN classes ON competitors.classid = classes.id AND classes.name = ${sqlQuotedString(className)}
    WHERE runs.stageid = ${sqlInt(stage)}
      AND runs.isRunning = true`;
}

/** Running runs of a class in the stage for the Runs tab; see `parseRunRows`. */
export function classRunsQuery(className: string, stage: number): string {
  return `SELECT runs.id, runs.siid, runs.starttimems, runs.timems, runs.disqualified, runs.mispunch, runs.notcompeting,
      competitors.id AS competitor_id, competitors.firstname, competitors.lastname, competitors.registration
    FROM runs
    INNER JOIN competitors ON runs.competitorid = competitors.id
    INNER JOIN classes ON competitors.classid = classes.id AND classes.name = ${sqlQuotedString(className)}
    WHERE runs.stageid = ${sqlInt(stage)}
      AND runs.isRunning = true`;
}

export function registrationQuery(registration: string): string {
  return `SELECT * FROM registrations WHERE registrations.registration = ${sqlQuotedString(registration)}`;
}
