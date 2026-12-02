import type { RpcValue } from "libshv-js";
import { parse } from "valibot";

import { useAppConfig } from "~/context/AppConfig";
import { useWsClient } from "~/context/WsClient";
import { callRpcMethod } from "~/lib/rpc";
import { createSqlTable, type TableCell } from "~/lib/SqlTable";
import { isRecordEmpty, makeMapRecursive, rpcMapToObject } from "~/lib/utils";
import { parseEventConfig, type EventConfig } from "~/lib/eventConfig";
import { parseClassDefs, type ClassDef } from "~/lib/classDef";
import { parseResultRows, rankResults, type ResultRow } from "~/lib/results";
import type { RunChange } from "~/lib/runEdit";
import { parseRunRows, sortRuns, type RunRow } from "~/lib/runs";
import { lateEntryRpcParams, parseRunnerEntryRows, parseRunnerRows, type LateEntry, type RunnerEntryRow } from "~/lib/runnerEntry";
import {
  ApiTokenParamSchema,
  CreateEventParamSchema,
  CreateEventResultSchema,
  EventIdParamSchema,
  EventRecordSchema,
  EventRecordTableSchema,
  OpenEventResultSchema,
  UpdateEventRecordParamSchema,
  type EventRecord,
  type EventTableRecord,
} from "~/schema/event-record-schema";
import { CONFIG_QUERY, classRunsQuery, classesQuery, lateEntriesQuery, registrationQuery, resultsQuery, runsQuery } from "./sql";

/**
 * Typed qxeventd API over the current broker connection: each method makes the RPC call
 * and validates / parses its result, so components deal with neither SHV paths nor wire formats.
 * Has to be called in a component (it reads the WS client and config contexts).
 */
export function useQxEventApi() {
  const { wsClient } = useWsClient();
  const config = useAppConfig();

  const call = (path: string, method: string, params?: RpcValue) => callRpcMethod(wsClient(), path, method, params);
  const callEventCtl = (method: string, params?: RpcValue) => call(config.eventCtlApiPath(), method, params);
  const query = (eventId: number, sql: string) => call(config.eventSqlApiPath(eventId), "query", [sql]);
  /** Updates the given columns of an event DB record, the server announces the change by recchng. */
  const updateRecord = async (eventId: number, table: string, id: number, record: Record<string, RpcValue>) => {
    const updated = await call(config.eventSqlApiPath(eventId), "update", makeMapRecursive({ table, id, record: makeMapRecursive(record) }));
    if (updated !== true) throw new Error(`Record ${id} not found in ${table}`);
  };
  const eventIdParam = (eventId: number) => makeMapRecursive(parse(EventIdParamSchema, { event_id: eventId }));

  return {
    // qxeventd event registry

    listEvents: async (): Promise<EventTableRecord[]> =>
      parse(EventRecordTableSchema, await callEventCtl("listEvents")),

    /** @returns the new event's id */
    createEvent: async (owner: string): Promise<number> => {
      const result = await callEventCtl("createEvent", makeMapRecursive(parse(CreateEventParamSchema, { owner })));
      return parse(CreateEventResultSchema, rpcMapToObject(result)).event_id;
    },

    /** Full event record, including `api_token`, for editing. */
    readEventRecord: async (eventId: number): Promise<EventRecord> =>
      parse(EventRecordSchema, rpcMapToObject(await callEventCtl("readEventRecord", eventIdParam(eventId)))),

    /** Event record of an opened event. */
    eventData: async (eventId: number): Promise<EventRecord> =>
      parse(EventRecordSchema, rpcMapToObject(await callEventCtl("eventData", eventIdParam(eventId)))),

    updateEventRecord: async (eventId: number, change: Record<string, RpcValue>): Promise<void> => {
      const params = parse(UpdateEventRecordParamSchema, { event_id: eventId, change });
      await callEventCtl("updateEventRecord", makeMapRecursive({ event_id: params.event_id, change: makeMapRecursive(params.change) }));
    },

    deleteEvent: async (apiToken: string): Promise<void> => {
      const result = await callEventCtl("deleteEvent", makeMapRecursive(parse(ApiTokenParamSchema, { api_token: apiToken })));
      if (!result) throw new Error("Failed to delete event");
    },

    /** Opens the event DB in qxeventd, @returns its mount point */
    openEvent: async (eventId: number): Promise<string> =>
      parse(OpenEventResultSchema, rpcMapToObject(await callEventCtl("openEvent", eventIdParam(eventId)))).mount_point,

    // Event DB

    readEventConfig: async (eventId: number): Promise<EventConfig> =>
      parseEventConfig(await query(eventId, CONFIG_QUERY)),

    listClasses: async (eventId: number, stage: number): Promise<ClassDef[]> =>
      parseClassDefs(await query(eventId, classesQuery(stage))),

    listRuns: async (eventId: number, classId: number, stage: number): Promise<RunnerEntryRow[]> =>
      parseRunnerRows(await query(eventId, runsQuery(classId, stage))),

    /** Ranked results, see `rankResults`. */
    listResults: async (eventId: number, classId: number, stage: number): Promise<ResultRow[]> =>
      rankResults(parseResultRows(await query(eventId, resultsQuery(classId, stage)))),

    /** Runs of the Runs tab sorted by start time. */
    listClassRuns: async (eventId: number, classId: number, stage: number): Promise<RunRow[]> =>
      sortRuns(parseRunRows(await query(eventId, classRunsQuery(classId, stage)))),

    /** Saves the changed run and competitor columns, for organizers only. */
    updateRun: async (eventId: number, runId: number, competitorId: number, change: RunChange): Promise<void> => {
      if (!isRecordEmpty(change.competitor)) await updateRecord(eventId, "competitors", competitorId, change.competitor);
      if (!isRecordEmpty(change.run)) await updateRecord(eventId, "runs", runId, change.run);
    },

    /** @param ownerId when set, only this user's late entries */
    listLateEntries: async (eventId: number, stage: number, ownerId: string | undefined): Promise<RunnerEntryRow[]> =>
      parseRunnerEntryRows(await query(eventId, lateEntriesQuery(stage, ownerId))),

    /** One late entry of the stage, undefined when it is not there or not owned by `ownerId` (when set). */
    getLateEntry: async (eventId: number, stage: number, ownerId: string | undefined, changeId: number): Promise<RunnerEntryRow | undefined> =>
      parseRunnerEntryRows(await query(eventId, lateEntriesQuery(stage, ownerId, changeId)))[0],

    findRegistrations: async (eventId: number, registration: string): Promise<Record<string, TableCell>[]> => {
      const table = createSqlTable(await query(eventId, registrationQuery(registration)));
      return Array.from({ length: table.rowCount() }, (_, i) => table.recordAt(i));
    },

    /** Creates (no `changeId`) or updates a late entry. */
    updateLateEntry: async (eventId: number, stageId: number, changeId: number | undefined, lateEntry: LateEntry): Promise<void> => {
      await call(config.eventApiPath(eventId), "updateLateEntry", lateEntryRpcParams(stageId, changeId, lateEntry));
    },
  };
}

export type QxEventApi = ReturnType<typeof useQxEventApi>;
